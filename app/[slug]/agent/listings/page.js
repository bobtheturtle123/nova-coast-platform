import { redirect } from "next/navigation";

// The portal Listings hub now lives at /[slug]/agent. This legacy route is kept
// only so old bookmarks/links keep working.
export default function AgentListingsRedirect({ params }) {
  redirect(`/${params.slug}/agent`);
}
