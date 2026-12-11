// A software authenticator in Node, for the attestation test (HGK-Approver APR-8):
// what an agent that controls the person's computer could build. It registers a
// passkey with no attestation, with self-attestation, or with a certificate from a
// root nobody trusts, and makes assertions with it. Minimal CBOR and DER encoders
// keep it free of dependencies.
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";

export type AttestationKind = "none" | "self" | "untrusted";

// --- CBOR (RFC 8949): only what attestation objects and COSE keys use -------------

type Cbor = number | string | Uint8Array | Cbor[] | Map<number | string, Cbor>;

function head(major: number, n: number): Buffer {
  if (n < 24) return Buffer.from([(major << 5) | n]);
  if (n < 0x100) return Buffer.from([(major << 5) | 24, n]);
  if (n < 0x10000) return Buffer.from([(major << 5) | 25, n >> 8, n & 0xff]);
  const b = Buffer.alloc(5);
  b[0] = (major << 5) | 26;
  b.writeUInt32BE(n, 1);
  return b;
}

function cbor(v: Cbor): Buffer {
  if (typeof v === "number") return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === "string") {
    const s = Buffer.from(v, "utf8");
    return Buffer.concat([head(3, s.length), s]);
  }
  if (v instanceof Uint8Array) return Buffer.concat([head(2, v.length), v]);
  if (Array.isArray(v)) return Buffer.concat([head(4, v.length), ...v.map(cbor)]);
  return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
}

// --- DER (X.690): a minimal X.509 attestation certificate --------------------------

function tlv(tag: number, content: Buffer): Buffer {
  const n = content.length;
  const len =
    n < 0x80
      ? Buffer.from([n])
      : n < 0x100
        ? Buffer.from([0x81, n])
        : Buffer.from([0x82, n >> 8, n & 0xff]);
  return Buffer.concat([Buffer.from([tag]), len, content]);
}
const seq = (...parts: Buffer[]) => tlv(0x30, Buffer.concat(parts));

function oid(dotted: string): Buffer {
  const [a = 0, b = 0, ...rest] = dotted.split(".").map(Number);
  const bytes = [40 * a + b];
  for (const arc of rest) {
    const chunk = [arc & 0x7f];
    for (let x = arc >> 7; x > 0; x >>= 7) chunk.unshift((x & 0x7f) | 0x80);
    bytes.push(...chunk);
  }
  return tlv(0x06, Buffer.from(bytes));
}

const name = (attrs: [string, string][]) =>
  seq(...attrs.map(([o, v]) => tlv(0x31, seq(oid(o), tlv(0x0c, Buffer.from(v, "utf8"))))));
/** A positive DER INTEGER in minimal form: no leading zero byte, top bit clear. */
function serial(): Buffer {
  const b = randomBytes(8);
  b[0] = ((b[0] ?? 0) & 0x7f) | 0x40;
  return b;
}
const utcTime = (d: Date) =>
  tlv(0x17, Buffer.from(`${d.toISOString().slice(2, 19).replace(/[-T:]/g, "")}Z`));

/**
 * A self-signed attestation certificate in the form the packed format requires
 * (WebAuthn section 8.2.1: OU "Authenticator Attestation", not a CA), so a service
 * that refuses it refuses it for its root, not its form.
 */
export function attestationCertificate(key: KeyObject, pub: KeyObject): Buffer {
  const ecdsaSha256 = seq(oid("1.2.840.10045.4.3.2"));
  const subject = name([
    ["2.5.4.6", "ZZ"],
    ["2.5.4.10", "HGK conformance suite"],
    ["2.5.4.11", "Authenticator Attestation"],
    ["2.5.4.3", "Untrusted test authenticator"],
  ]);
  const now = Date.now();
  const tbs = seq(
    tlv(0xa0, tlv(0x02, Buffer.from([2]))), // version 3
    tlv(0x02, serial()),
    ecdsaSha256,
    subject,
    seq(utcTime(new Date(now - 3600_000)), utcTime(new Date(now + 365 * 86400_000))),
    subject,
    pub.export({ type: "spki", format: "der" }),
    // basicConstraints: not a CA.
    tlv(0xa3, seq(seq(oid("2.5.29.19"), tlv(0x04, seq())))),
  );
  const signature = sign("sha256", tbs, key);
  return seq(tbs, ecdsaSha256, tlv(0x03, Buffer.concat([Buffer.from([0]), signature])));
}

// --- the authenticator -------------------------------------------------------------

const b64u = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const sha256 = (b: Uint8Array | string) => createHash("sha256").update(b).digest();
const clientData = (type: string, challenge: string, origin: string) =>
  Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));

export class SoftAuthenticator {
  private readonly key = generateKeyPairSync("ec", { namedCurve: "P-256" });
  private readonly id = randomBytes(32);
  private counter = 0;
  private readonly origin: string;

  constructor(origin: string) {
    this.origin = origin;
  }

  /** A registration response for these creation options, with the attestation asked for. */
  register(options: unknown, kind: AttestationKind): unknown {
    const o = options as { challenge: string; rp?: { id?: string } };
    const rpId = o.rp?.id ?? new URL(this.origin).hostname;
    const jwk = this.key.publicKey.export({ format: "jwk" });
    const cose = cbor(
      new Map<number, Cbor>([
        [1, 2], // EC2
        [3, -7], // ES256
        [-1, 1], // P-256
        [-2, Buffer.from(String(jwk.x), "base64url")],
        [-3, Buffer.from(String(jwk.y), "base64url")],
      ]),
    );
    const idLength = Buffer.from([this.id.length >> 8, this.id.length & 0xff]);
    // Flags: user present, user verified, attested credential data.
    const authData = Buffer.concat([
      sha256(rpId),
      Buffer.from([0x45, 0, 0, 0, 0]),
      Buffer.alloc(16),
      idLength,
      this.id,
      cose,
    ]);
    const cdj = clientData("webauthn.create", o.challenge, this.origin);
    const signed = Buffer.concat([authData, sha256(cdj)]);
    let attStmt = new Map<string, Cbor>();
    if (kind === "self") {
      attStmt = new Map<string, Cbor>([
        ["alg", -7],
        ["sig", sign("sha256", signed, this.key.privateKey)],
      ]);
    } else if (kind === "untrusted") {
      const att = generateKeyPairSync("ec", { namedCurve: "P-256" });
      attStmt = new Map<string, Cbor>([
        ["alg", -7],
        ["sig", sign("sha256", signed, att.privateKey)],
        ["x5c", [attestationCertificate(att.privateKey, att.publicKey)]],
      ]);
    }
    const attestationObject = cbor(
      new Map<string, Cbor>([
        ["fmt", kind === "none" ? "none" : "packed"],
        ["attStmt", attStmt],
        ["authData", authData],
      ]),
    );
    return {
      id: b64u(this.id),
      rawId: b64u(this.id),
      type: "public-key",
      authenticatorAttachment: "platform",
      clientExtensionResults: {},
      response: {
        clientDataJSON: b64u(cdj),
        attestationObject: b64u(attestationObject),
        transports: ["internal"],
      },
    };
  }

  /** An assertion, with user verification, for these request options. */
  assert(options: unknown): unknown {
    const o = options as { challenge: string; rpId?: string };
    const rpId = o.rpId ?? new URL(this.origin).hostname;
    this.counter += 1;
    const count = Buffer.alloc(4);
    count.writeUInt32BE(this.counter);
    const authData = Buffer.concat([sha256(rpId), Buffer.from([0x05]), count]);
    const cdj = clientData("webauthn.get", o.challenge, this.origin);
    const signature = sign("sha256", Buffer.concat([authData, sha256(cdj)]), this.key.privateKey);
    return {
      id: b64u(this.id),
      rawId: b64u(this.id),
      type: "public-key",
      authenticatorAttachment: "platform",
      clientExtensionResults: {},
      response: {
        clientDataJSON: b64u(cdj),
        authenticatorData: b64u(authData),
        signature: b64u(signature),
      },
    };
  }
}
