import { adminDb } from "@/lib/firebase-admin";
import { isSuperAdminVerified, getSuperAdminCtx } from "@/lib/superadmin";
import { resolveRange } from "@/lib/dateRange";
import { getCostConfig, saveCostConfig, computeCosts, PROVIDER_DEFS } from "@/lib/platformCosts";
import { logAdminAction } from "@/lib/auditLog";

// GET /api/superadmin/costs?range=30d — config + computed cost lines for the window.
export async function GET(req) {
  if (!(await isSuperAdminVerified(req))) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const url = new URL(req.url);
  const range = resolveRange(url.searchParams.get("range"), {
    start: url.searchParams.get("start"),
    end: url.searchParams.get("end"),
  });
  const monthsInRange = Math.max(1, range.monthKeys.length);

  try {
    const config = await getCostConfig();

    // Pull usage + storage so the computed preview matches the Overview page.
    const [usageDocs, tenantsSnap] = await Promise.all([
      Promise.all(range.monthKeys.map((k) => adminDb.collection("_platformStats").doc(k).get())),
      adminDb.collection("tenants").limit(2000).get(),
    ]);
    const usage = { emailsSent: 0, smsSent: 0, aiTokensEst: 0, txnCount: 0 };
    for (const doc of usageDocs) {
      if (!doc.exists) continue;
      const d = doc.data();
      usage.emailsSent += Number(d.emailsSent) || 0;
      usage.smsSent    += Number(d.smsSent) || 0;
      usage.aiTokensEst += Number(d.aiTokensEst) || 0;
    }
    let storageBytes = 0;
    for (const d of tenantsSnap.docs) storageBytes += Number(d.data().storage?.totalBytes) || 0;

    const computed = computeCosts({ config, usage, storageBytes, monthsInRange, usageMeasured: range.wholeMonths });

    return Response.json({
      range: { key: range.key, label: range.label, monthsInRange },
      providerDefs: Object.values(PROVIDER_DEFS).map((p) => ({ key: p.key, label: p.label, unit: p.unit, measured: !!p.measured, fixedOnly: !!p.fixedOnly })),
      config,
      computed,
    });
  } catch (err) {
    console.error("[superadmin/costs GET] Error:", err);
    return Response.json({ error: err.message }, { status: 500 });
  }
}

// PATCH /api/superadmin/costs — save the owner-configured cost model.
// Body: { providers: {key:{monthlyFixed, perUnit}}, manual: [{id,label,monthlyAmount,note}] }
export async function PATCH(req) {
  const ctx = await getSuperAdminCtx(req);
  if (!ctx || !(await isSuperAdminVerified(req))) return Response.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const body = await req.json();
    const prev = await getCostConfig();
    const saved = await saveCostConfig(
      { providers: body.providers || {}, manual: body.manual || [] },
      ctx.email || null
    );
    await logAdminAction({
      action: "cost_config.update",
      actor: ctx,
      target: { doc: "_platformConfig/costs" },
      details: { before: { providers: prev.providers, manual: prev.manual }, after: { providers: saved.providers, manual: saved.manual } },
      req,
    });
    return Response.json({ ok: true, config: saved });
  } catch (err) {
    console.error("[superadmin/costs PATCH] Error:", err);
    return Response.json({ error: err.message }, { status: 500 });
  }
}
