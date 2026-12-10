import { isIP } from 'node:net';

/**
 * Addresses a school types in (today: the SMS gateway's send URL) are requested by OUR server.
 * Our server can reach places an outsider cannot: its own machine, the hosting provider's
 * metadata service, other machines on a private network. An address that points there would
 * turn "send an SMS" into "fetch an internal page and show me the answer".
 *
 * So such an address must be on the public internet. This file decides what "public" means;
 * lib/net/public-request.ts applies it to the address the connection is really made to.
 */

function ipv4Octets(address: string): number[] | null {
  const parts = address.split('.');
  if (parts.length !== 4) return null;
  const octets = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : NaN));
  return octets.every((o) => o >= 0 && o <= 255) ? octets : null;
}

function isPublicIpv4(address: string): boolean {
  const o = ipv4Octets(address);
  if (!o) return false;
  const [a, b, c] = o as [number, number, number, number];
  if (a === 0) return false; // "this network"
  if (a === 10) return false; // private
  if (a === 100 && b >= 64 && b <= 127) return false; // shared address space (carrier NAT)
  if (a === 127) return false; // this machine
  if (a === 169 && b === 254) return false; // link-local, where cloud metadata services live
  if (a === 172 && b >= 16 && b <= 31) return false; // private
  if (a === 192 && b === 0 && c === 0) return false; // protocol assignments
  if (a === 192 && b === 0 && c === 2) return false; // documentation
  if (a === 192 && b === 88 && c === 99) return false; // old 6to4 relays
  if (a === 192 && b === 168) return false; // private
  if (a === 198 && (b === 18 || b === 19)) return false; // benchmarking
  if (a === 198 && b === 51 && c === 100) return false; // documentation
  if (a === 203 && b === 0 && c === 113) return false; // documentation
  if (a >= 224) return false; // multicast, reserved, broadcast
  return true;
}

/** The eight 16-bit groups of an IPv6 address, or null when it is not one. */
function ipv6Groups(address: string): number[] | null {
  if (address.includes('%')) return null; // a zone id names a local interface
  let text = address;
  // An IPv4 address written in the last 32 bits: turn it into two groups.
  const lastColon = text.lastIndexOf(':');
  const tail = text.slice(lastColon + 1);
  if (tail.includes('.')) {
    const o = ipv4Octets(tail);
    if (!o) return null;
    const [a, b, c, d] = o as [number, number, number, number];
    text = `${text.slice(0, lastColon + 1)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const parse = (part: string) => (part === '' ? [] : part.split(':').map((g) => (/^[0-9a-f]{1,4}$/i.test(g) ? parseInt(g, 16) : NaN)));
  const head = parse(halves[0] ?? '');
  const rest = halves.length === 2 ? parse(halves[1] ?? '') : [];
  if ([...head, ...rest].some((g) => Number.isNaN(g))) return null;
  if (halves.length === 1) return head.length === 8 ? head : null;
  const missing = 8 - head.length - rest.length;
  if (missing < 1) return null;
  return [...head, ...new Array<number>(missing).fill(0), ...rest];
}

function isPublicIpv6(address: string): boolean {
  const g = ipv6Groups(address);
  if (!g) return false;
  const [g0, g1, g2, g3, g4, g5, g6, g7] = g as [number, number, number, number, number, number, number, number];
  const embedded = `${g6 >> 8}.${g6 & 255}.${g7 >> 8}.${g7 & 255}`;
  const zeroTo = (n: number) => g.slice(0, n).every((x) => x === 0);

  if (zeroTo(5) && g5 === 0xffff) return isPublicIpv4(embedded); // an IPv4 address in IPv6 clothing
  if (zeroTo(6)) return false; // unspecified, this machine, and the old "IPv4-compatible" form
  if (g0 === 0x64 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) return isPublicIpv4(embedded); // NAT64
  if (g0 === 0x100 && g1 === 0 && g2 === 0 && g3 === 0) return false; // discard
  if ((g0 & 0xfe00) === 0xfc00) return false; // unique local (private)
  if ((g0 & 0xffc0) === 0xfe80) return false; // link-local
  if ((g0 & 0xffc0) === 0xfec0) return false; // site-local (retired)
  if ((g0 & 0xff00) === 0xff00) return false; // multicast
  if (g0 === 0x2001 && g1 === 0xdb8) return false; // documentation
  if (g0 === 0x2001 && g1 === 0) return false; // Teredo: tunnels to an IPv4 address inside
  if (g0 === 0x2002) return false; // 6to4: tunnels to an IPv4 address inside
  return true;
}

/** True for an address on the public internet. Anything unrecognised is not public. */
export function isPublicIp(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return isPublicIpv4(address);
  if (family === 6) return isPublicIpv6(address);
  return false;
}

const NOT_PUBLIC = "This address is inside a private network. Enter your SMS company's public address.";

/** Names that never mean a public server, whatever they resolve to. */
const LOCAL_SUFFIXES = ['.localhost', '.local', '.internal', '.intranet', '.lan', '.home', '.corp', '.home.arpa'];

/**
 * What is wrong with an address a school typed in, in words the school can act on; null when it
 * may be saved. This reads the text only. Whether the name RESOLVES to a public server is checked
 * when the request is made (public-request.ts), because that answer can change after saving.
 */
export function addressProblem(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return 'Enter the full address, starting with https://';
  }
  if (url.protocol !== 'https:') return 'Use an https:// address.';
  if (url.username || url.password) return 'Remove the user name and password from the address; the API key goes in its own box.';
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '');
  if (!host) return 'Enter the full address, starting with https://';
  if (isIP(host)) return isPublicIp(host) ? null : NOT_PUBLIC;
  if (host === 'localhost' || !host.includes('.') || LOCAL_SUFFIXES.some((s) => host.endsWith(s))) return NOT_PUBLIC;
  return null;
}
