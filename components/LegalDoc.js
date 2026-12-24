// components/LegalDoc.js
// ─────────────────────────────────────────────────────────────────────────────
// Server component that renders a single legal document from the versioned
// registry (lib/legal/registry.js). It is the single rendering path for every
// registry-backed legal page, so the text shown to users, the text covered by
// the build gate, and the text bound into acceptance evidence are guaranteed to
// be identical.
//
// While a document's status is "draft" (the operator is undecided / entity
// fields are unresolved and the owner has not approved publication), a visible
// banner marks it as not yet in force. Pages set robots:noindex for drafts.
// ─────────────────────────────────────────────────────────────────────────────

import { buildDocument } from "@/lib/legal/registry";
import { getLegalEntity } from "@/lib/legal/entity";

function Block({ block }) {
  if (block.list) {
    return (
      <ul className="list-disc pl-5 space-y-1">
        {block.list.map((item, i) => (
          <li key={i}>{item}</li>
        ))}
      </ul>
    );
  }
  return <p>{block.p}</p>;
}

export default function LegalDoc({ slug }) {
  const doc = buildDocument(slug);
  if (!doc) {
    return (
      <article className="prose prose-sm prose-gray max-w-none">
        <h1 className="text-2xl font-bold text-gray-900">Document unavailable</h1>
        <p className="text-sm text-gray-600">This legal document is not currently available.</p>
      </article>
    );
  }

  const entity = getLegalEntity();
  const effective = entity.DATE || "pending";
  const entityVersion = entity.VERSION;
  const isDraft = doc.status === "draft";

  return (
    <article className="prose prose-sm prose-gray max-w-none">
      <h1 className="text-2xl font-bold text-gray-900 mb-1">{doc.title}</h1>
      <p className="text-sm text-gray-400 mb-6">
        Document version {doc.version}
        {entityVersion ? ` · policy set ${entityVersion}` : ""} · Effective {effective}
      </p>

      {isDraft && (
        <div className="not-prose mb-8 rounded-xl border border-amber-200 bg-amber-50 px-5 py-4 text-sm text-amber-900 leading-relaxed">
          <strong>Draft — not yet in force.</strong> This document is pending legal
          review and owner approval, and the operator’s legal identity and contacts
          are not yet configured. It is shown for review only and is not binding.
        </div>
      )}

      {doc.sections.map((section, si) => (
        <section key={si} className="mb-8">
          <h2 className="text-base font-semibold text-gray-800 mt-8 mb-3">{section.heading}</h2>
          <div className="text-sm text-gray-600 space-y-3 leading-relaxed">
            {section.blocks.map((block, bi) => (
              <Block key={bi} block={block} />
            ))}
          </div>
        </section>
      ))}
    </article>
  );
}
