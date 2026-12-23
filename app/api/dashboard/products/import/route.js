import { adminDb, adminAuth } from "@/lib/firebase-admin";
import { rateLimitTenant } from "@/lib/rateLimit";
import { acquireLock } from "@/lib/opLock";
import { callAI, aiAvailable } from "@/lib/ai";
import { isAiBudgetError } from "@/lib/aiBudget";

async function getCtx(req) {
  const auth = req.headers.get("Authorization")?.replace("Bearer ", "");
  if (!auth) return null;
  try {
    const decoded = await adminAuth.verifyIdToken(auth);
    if (!decoded.tenantId) return null;
    return { tenantId: decoded.tenantId };
  } catch { return null; }
}

// POST /api/dashboard/products/import
// Parses pricing text (or fetches URL) using AI and creates draft products
export async function POST(req) {
  const ctx = await getCtx(req);
  if (!ctx) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const { mode, content, targetType = "services", useTiers = false, preview = false, applyTiers = null } = await req.json();
  if (!content) return Response.json({ error: "content required" }, { status: 400 });

  // Serialize imports per tenant so a double-click (or two tabs) can't run two
  // concurrent batch writes / AI calls at once and pile resources up.
  const lock = await acquireLock(ctx.tenantId, "products-import", 120);
  if (!lock.ok) return Response.json({ error: lock.error }, { status: 429 });

  try {

  // AI-backed modes require the key + rate limit; CSV is parsed locally so skip those checks
  if (mode !== "csv") {
    if (!aiAvailable()) {
      return Response.json({ error: "AI not configured. Set DEEPSEEK_API_KEY or OPENAI_API_KEY to enable pricing import." }, { status: 503 });
    }
    const rl = await rateLimitTenant(ctx.tenantId, "products-import", 5, 3600);
    if (rl.limited) {
      return Response.json({ error: "Import limit reached. Please wait before running another import." }, { status: 429 });
    }
  }

  // ── CSV mode: parse directly without AI ───────────────────────────────────
  if (mode === "csv") {
    function parseCSVLine(line) {
      const result = [];
      let cur = "", inQ = false;
      for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (c === '"') {
          if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
          else { inQ = !inQ; }
        } else if (c === "," && !inQ) {
          result.push(cur); cur = "";
        } else {
          cur += c;
        }
      }
      result.push(cur);
      return result.map((v) => v.trim());
    }

    // Extract a plain number from strings like "$39 per image", "$79.99", "299"
    function extractNumber(str) {
      const m = String(str || "").match(/[\d]+\.?\d*/);
      return m ? Number(m[0]) : 0;
    }

    // Repair common UTF-8-as-Latin1 mojibake found in exported CSVs (e.g. "Â·"
    // for "·", curly quotes/dashes) so imported copy reads cleanly.
    function fixText(str) {
      return String(str || "")
        .replace(/â€“/g, "–").replace(/â€”/g, "—")
        .replace(/â€™/g, "’").replace(/â€˜/g, "‘")
        .replace(/â€œ/g, "“").replace(/â€/g, "”").replace(/â€¦/g, "…")
        .replace(/Ã©/g, "é").replace(/Ã¨/g, "è").replace(/Ã±/g, "ñ").replace(/Ã¼/g, "ü")
        .replace(/Â·/g, "·").replace(/Â°/g, "°").replace(/Â /g, " ").replace(/Â/g, "")
        .trim();
    }

    // Extract the tier name from a column header like "Price_Tiny_Under_800" → "Tiny"
    // Handles both "price_tiny" and "Price_Tiny_Under_800" styles
    function extractTierName(header) {
      const lower = header.toLowerCase();
      if (!lower.startsWith("price_")) return null;
      const rest  = header.slice(6); // strip "price_" (case-insensitive position)
      const word  = rest.match(/^([A-Za-z]+)/)?.[1]; // first alphabetic word
      return word || null;
    }

    const rows = content.trim().split(/\r?\n/).map(parseCSVLine).filter((r) => r.some((c) => c));
    if (rows.length < 2) {
      return Response.json({ error: "CSV must have a header row and at least one data row." }, { status: 400 });
    }

    const rawHeaders = rows[0];
    const headers    = rawHeaders.map((h) => h.toLowerCase().trim());
    const col  = (name) => headers.indexOf(name);
    const colf = (...names) => { for (const n of names) { const i = col(n); if (i >= 0) return i; } return -1; };

    // Support both our simple format and the extended format
    // Generous aliases so exports from Aryeo, HD Photo Hub, Spiro, etc. map too.
    const typeIdx         = colf("type", "category", "kind", "product type");
    const nameIdx         = colf("name", "service name", "title", "product", "product name", "package name", "item", "item name");
    const descIdx         = colf("description", "summary", "details");
    const priceIdx        = colf("price", "fixed price / unit", "fixed price", "unit price", "cost", "amount", "rate", "base price");
    const taglineIdx      = colf("tagline", "tier tag", "subtitle");
    const marketingIdx    = colf("marketing summary", "marketing");
    const featureIdx      = colf("feature list", "deliverables", "features", "includes", "what's included");
    const badgeIdx        = col("badge");
    const pricingModelIdx = colf("pricing model");
    const imageIdx        = colf("image url", "image");
    const imageAltIdx     = col("image alt text");

    // Detect all tier-price columns (headers starting with "price_" that aren't just "price")
    const tierCols = rawHeaders.reduce((acc, rawH, i) => {
      const tierName = extractTierName(rawH);
      if (tierName) acc.push({ name: tierName, idx: i });
      return acc;
    }, []);

    // If the CSV has tier columns, treat it as tiered regardless of the checkbox
    const hasTierCols = tierCols.length > 0;

    // Derive sqft tier definitions ({ name, label, max }) from the Price_* column
    // headers, so we can offer to sync the studio's tiers to match the file.
    function buildTierDefs() {
      const defs = tierCols.map(({ name, idx }) => {
        const raw      = rawHeaders[idx] || "";
        const afterPx  = raw.replace(/^price_/i, "");
        const labelRaw = afterPx.slice(name.length).replace(/^_+/, "");
        // Underscores stand in for spaces/commas. Re-join thousands groups so
        // "801_2_500" reads as 801 and 2500 (not 801, 2, 500).
        let cleaned = labelRaw.replace(/_/g, " ").replace(/(\d{1,3})\s+(\d{3})\b/g, "$1$2").trim();
        const label = cleaned.replace(/\bsqft\b/i, "sqft");
        const nums  = (cleaned.match(/\d[\d,]*/g) || []).map((n) => Number(n.replace(/,/g, "")));
        let max = null;
        if (/\+|plus|over|above|and\s*up/i.test(cleaned)) max = 999999;
        else if (nums.length) max = nums[nums.length - 1];
        return { name, label: label || name, max };
      });
      for (let i = 0; i < defs.length; i++) {
        if (defs[i].max == null) {
          defs[i].max = i === defs.length - 1 ? 999999 : (defs[i - 1]?.max ? defs[i - 1].max + 1500 : 1500 * (i + 1));
        }
      }
      if (defs.length) defs[defs.length - 1].max = 999999;
      return defs;
    }
    const tierDefs = hasTierCols ? buildTierDefs() : [];

    const tenantRef = adminDb.collection("tenants").doc(ctx.tenantId);
    const created   = { packages: [], services: [], addons: [] };
    const parsed    = []; // flat preview list
    let count = 0;

    for (const row of rows.slice(1)) {
      if (!row.some((c) => c)) continue;
      const rawName = nameIdx >= 0 ? row[nameIdx] : "";
      if (!rawName) continue;
      if (count >= 100) break;

      // Type mapping: handles Package/A La Carte/Add-On/packages/services/addons
      const rawType = (typeIdx >= 0 ? row[typeIdx] : "").toLowerCase().trim();
      const type = rawType === "package"    ? "packages"
                 : rawType === "service"    ? "services"
                 : rawType === "addon"      ? "addons"
                 : rawType === "add-on"     ? "addons"
                 : rawType === "add on"     ? "addons"
                 : rawType === "a la carte" ? "services"
                 : rawType === "ala carte"  ? "services"
                 : ["packages","services","addons"].includes(rawType) ? rawType
                 : "services";

      // Pricing model from column or inferred from presence of tier columns
      const pricingModel = pricingModelIdx >= 0
        ? row[pricingModelIdx].toUpperCase().trim()
        : (hasTierCols ? "TIER_BASED" : "FIXED");

      // Price for flat-rate items — strip text like "per image"
      const flatPrice = priceIdx >= 0 ? extractNumber(row[priceIdx]) : 0;

      // Marketing copy: "Short tagline | Long description" or plain string
      let description = descIdx >= 0 ? row[descIdx] : "";
      let tagline     = taglineIdx >= 0 ? row[taglineIdx] : "";
      if (marketingIdx >= 0 && row[marketingIdx]) {
        const parts = row[marketingIdx].split("|").map((s) => s.trim()).filter(Boolean);
        if (!tagline && parts[0]) tagline = parts[0];
        // Use the richest (longest) marketing line as the description.
        if (!description && parts.length) description = [...parts].sort((a, b) => b.length - a.length)[0];
      }

      // Feature list / deliverables
      const deliverables = (featureIdx >= 0
        ? row[featureIdx].split("|").map((s) => s.trim()).filter(Boolean)
        : []).map(fixText);

      // Badge → featured flag + badge text
      const badgeText    = badgeIdx >= 0 ? row[badgeIdx].trim() : "";
      const isFeatured   = badgeText.toLowerCase().includes("most popular") || badgeText.toLowerCase().includes("featured");

      // Image
      const thumbnailUrl = imageIdx >= 0 ? row[imageIdx].trim() : "";

      // Tier prices
      let priceTiers = null;
      if (pricingModel === "TIER_BASED" && tierCols.length > 0) {
        priceTiers = {};
        for (const { name: tierName, idx } of tierCols) {
          const v = Number(row[idx]) || 0;
          if (v > 0) priceTiers[tierName] = v;
        }
        if (Object.keys(priceTiers).length === 0) priceTiers = null;
      }

      // Fold tagline + deliverables into the (editable) description so nothing
      // lands in hidden, uneditable fields. Title + description only.
      const descParts = [fixText(description)];
      if (tagline) descParts.unshift(fixText(tagline));
      if (deliverables.length) descParts.push("Includes: " + deliverables.join(", "));
      const fullDescription = descParts.filter(Boolean).join("\n").slice(0, 800);

      const doc = {
        type,
        name:        fixText(rawName).slice(0, 100),
        description: fullDescription,
        price:       priceTiers ? 0 : flatPrice,
        active:      false,
        ...(priceTiers       ? { priceTiers }       : {}),
        ...(isFeatured       ? { featured: true }   : {}),
        ...(badgeText && !isFeatured ? { badge: badgeText.slice(0, 50) } : {}),
        ...(thumbnailUrl     ? { thumbnailUrl, mediaUrls: [thumbnailUrl] } : {}),
      };
      parsed.push(doc);
      count++;
    }

    if (count === 0) {
      return Response.json({ error: "No valid rows found. Make sure the CSV has a 'name' or 'Service Name' column." }, { status: 422 });
    }

    // Compare detected tiers to the studio's current tiers (names, in order).
    const tenantSnap   = await tenantRef.get();
    const currentTiers = tenantSnap.data()?.pricingConfig?.tiers || [];
    const tiersDiffer  = tierDefs.length > 0 &&
      JSON.stringify(currentTiers.map((t) => t.name)) !== JSON.stringify(tierDefs.map((t) => t.name));

    // PREVIEW: parse only, commit nothing.
    if (preview) {
      return Response.json({ preview: true, items: parsed, tierDefs, tiersDiffer, count });
    }

    // COMMIT
    const batch = adminDb.batch();
    for (const doc of parsed) {
      const ref = tenantRef.collection(doc.type).doc();
      const full = { ...doc, id: ref.id, createdAt: new Date(), importedAt: new Date() };
      batch.set(ref, full);
      created[doc.type].push(full);
    }
    // Optionally sync the studio's sqft tiers to match the imported file so the
    // tier prices line up and produce accurate booking prices.
    if (Array.isArray(applyTiers) && applyTiers.length > 0) {
      const cleanTiers = applyTiers
        .filter((t) => t && t.name)
        .map((t) => ({ name: String(t.name).slice(0, 40), label: String(t.label || t.name).slice(0, 60), max: Number(t.max) || 999999 }));
      const existingPC = tenantSnap.data()?.pricingConfig || {};
      batch.update(tenantRef, { pricingConfig: { ...existingPC, mode: existingPC.mode || "sqft", tiers: cleanTiers } });
    }

    await batch.commit();
    return Response.json({ imported: count, items: created, tiersApplied: Array.isArray(applyTiers) && applyTiers.length > 0 });
  }

  let text = content;

  function stripHtml(html) {
    return html
      .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "")
      .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "")
      .replace(/<noscript[^>]*>[\s\S]*?<\/noscript>/gi, "")
      .replace(/<\/(?:p|div|li|h[1-6]|section|article|tr|td|th|br)[^>]*>/gi, "\n")
      .replace(/<[^>]+>/g, "")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&#\d+;/g, " ")
      .replace(/[ \t]{3,}/g, "  ")
      .replace(/\n{4,}/g, "\n\n")
      .trim();
  }

  // If URL mode, fetch the page content
  if (mode === "url") {
    try {
      const fetchRes = await fetch(content, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
          "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "en-US,en;q=0.9",
        },
        redirect: "follow",
        signal: AbortSignal.timeout(10000),
      });
      if (!fetchRes.ok) {
        return Response.json({ error: `Could not fetch URL (HTTP ${fetchRes.status}). Try pasting the pricing text instead.` }, { status: 400 });
      }
      const html = await fetchRes.text();
      text = stripHtml(html).slice(0, 8000);
      if (text.trim().length < 50) {
        return Response.json({ error: "Page content too short to parse. Try pasting the pricing text instead." }, { status: 400 });
      }
    } catch (err) {
      return Response.json({ error: "Could not fetch URL. Try pasting the pricing text instead." }, { status: 400 });
    }
  }

  // If text mode contains HTML (user pasted HTML source), strip tags
  if (mode !== "url" && (text.includes("</") || text.trimStart().startsWith("<"))) {
    text = stripHtml(text);
  }

  const prompt = `You are parsing real estate photography pricing from a website or document.
Extract ALL packages, services, and add-ons you can find. Be generous — include everything.

TEXT TO PARSE:
${text.slice(0, 5000)}

Return ONLY valid JSON array (no markdown). Each item:
{
  "name": "Service name",
  "type": "packages|services|addons",
  "price": 299,
  "description": "Brief description or empty string",
  "deliverables": ["25 edited photos", "24hr delivery"]
}

Rules:
- type must be "packages" for bundles, "services" for individual services, "addons" for extras
- price is a number (no $ sign)
- deliverables is array of strings describing what's included
- If unsure of type, use "services"
- Return at least 1 item if you find any pricing at all`;

  try {
    const raw    = await callAI([{ role: "user", content: prompt }], { max_tokens: 1500, temperature: 0.2 }, "products-import", { tenantId: ctx.tenantId });
    const clean  = raw.replace(/^```(?:json)?\n?/, "").replace(/\n?```$/, "").trim();
    const parsed = JSON.parse(clean);

    if (!Array.isArray(parsed) || parsed.length === 0) {
      return Response.json({ error: "No pricing items found. Try pasting the text directly." }, { status: 422 });
    }

    // Save as active:false (draft) products
    const tenantRef = adminDb.collection("tenants").doc(ctx.tenantId);
    const batch     = adminDb.batch();
    const created   = { packages: [], services: [], addons: [] };

    for (const item of parsed.slice(0, 20)) {
      const type = ["packages", "services", "addons"].includes(item.type) ? item.type : "services";
      const ref  = tenantRef.collection(type).doc();
      const doc  = {
        id:           ref.id,
        type,
        name:         String(item.name || "Unnamed Service").slice(0, 100),
        description:  String(item.description || "").slice(0, 500),
        price:        Number(item.price) || 0,
        deliverables: Array.isArray(item.deliverables) ? item.deliverables.map(String).slice(0, 10) : [],
        active:       false, // draft — admin reviews before publishing
        importedAt:   new Date(),
        createdAt:    new Date(),
      };
      batch.set(ref, doc);
      created[type].push(doc);
    }

    await batch.commit();
    const total = Object.values(created).flat().length;
    return Response.json({ imported: total, items: created });
  } catch (err) {
    if (isAiBudgetError(err)) {
      return Response.json({ error: err.userMessage }, { status: 429 });
    }
    console.error("[products/import] Error:", err);
    return Response.json({ error: "Failed to parse pricing. Try pasting the text manually." }, { status: 500 });
  }

  } finally {
    await lock.release();
  }
}
