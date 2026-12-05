// Share links that hold the whole build: nothing is stored on a server. The part of a
// URL after "#" never reaches the server, so neither Gearfinity nor the host sees it.
//   #b1=<base64url of the BuildDoc JSON, deflate-raw compressed>
//   #j1=<base64url of the JSON>   (browsers without CompressionStream)
import { DocError, parseDoc, type BuildDoc } from "./doc";

/** Above this a link may not survive being pasted into every app; the Share dialog says so. */
export const LINK_LIMIT = 6000;

function toB64url(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(s: string): Uint8Array {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  const out = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

/** The hash payload (without "#") for a document. */
export async function encodeShare(doc: BuildDoc): Promise<string> {
  const json = new TextEncoder().encode(JSON.stringify(doc));
  if (typeof CompressionStream !== "undefined") {
    try {
      return "b1=" + toB64url(await pipe(json, new CompressionStream("deflate-raw")));
    } catch {
      // fall through to the plain form
    }
  }
  return "j1=" + toB64url(json);
}

/** The document a location hash holds, or null when it holds none. Throws DocError when
 *  the hash is a share link that cannot be read. */
export async function decodeShare(hash: string): Promise<BuildDoc | null> {
  const h = hash.replace(/^#/, "");
  const m = h.match(/(?:^|&)(b1|j1)=([A-Za-z0-9_-]+)/);
  if (!m) return null;
  let bytes: Uint8Array;
  try {
    bytes = fromB64url(m[2]);
    if (m[1] === "b1") bytes = await pipe(bytes, new DecompressionStream("deflate-raw"));
  } catch {
    throw new DocError("This share link is damaged or cut short, so the build in it cannot be read.");
  }
  return parseDoc(new TextDecoder().decode(bytes));
}
