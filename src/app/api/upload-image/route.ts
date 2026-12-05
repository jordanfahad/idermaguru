import { jsonError } from "../_shared";

// Legacy forms no longer accept photos. Do not parse the body or persist it.
// The consent-gated voice advisor still offers an in-memory photo review.
export async function POST() {
  return jsonError("Photo uploads are no longer available here. Use the advisor's optional photo review.", 410);
}
