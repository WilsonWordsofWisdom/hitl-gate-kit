// A software WebAuthn authenticator for broken-service's tests: an ES256 key pair,
// packed attestation from a test key the service trusts in test mode (APR-8), or
// "none", and assertions signed like a real authenticator's. It also
// lets a test misbehave (no user verification, another origin) to check refusals.
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import { attestationCertificate } from "../../../conformance/src/runner/soft-authenticator.ts";

/** The attestation key the test service trusts (helpers.ts passes its public key). */
export const TEST_ATTESTATION = generateKeyPairSync("ec", { namedCurve: "P-256" });
const TEST_CERT = attestationCertificate(TEST_ATTESTATION.privateKey, TEST_ATTESTATION.publicKey);

// Minimal CBOR encoder: unsigned and negative integers, byte and text strings, maps.
function head(major: number, n: number): Buffer {
  if (n < 24) return Buffer.from([(major << 5) | n]);
  if (n < 256) return Buffer.from([(major << 5) | 24, n]);
  if (n < 65536) return Buffer.from([(major << 5) | 25, n >> 8, n & 255]);
  throw new Error("too long");
}
function cbor(v: number | string | Uint8Array | unknown[] | Map<number | string, unknown>): Buffer {
  if (typeof v === "number") return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === "string") {
    const b = Buffer.from(v, "utf8");
    return Buffer.concat([head(3, b.length), b]);
  }
  if (v instanceof Uint8Array) return Buffer.concat([head(2, v.length), Buffer.from(v)]);
  if (Array.isArray(v))
    return Buffer.concat([
      head(4, v.length),
      ...v.map((x) => cbor(x as Parameters<typeof cbor>[0])),
    ]);
  const parts = [head(5, v.size)];
  for (const [k, val] of v) parts.push(cbor(k), cbor(val as Parameters<typeof cbor>[0]));
  return Buffer.concat(parts);
}

const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const sha = (b: Uint8Array | string) => createHash("sha256").update(b).digest();

export interface AuthenticatorOptions {
  userVerified?: boolean;
  origin?: string;
  attachment?: "platform" | "cross-platform";
  attestation?: "trusted" | "none"; // registration only; default trusted
}

export class SoftAuthenticator {
  readonly id = randomBytes(16);
  private readonly privateKey: KeyObject;
  private readonly cose: Buffer;
  private counter = 0;
  private readonly origin: string;
  private readonly rpId: string;

  constructor(origin = "http://localhost:8080") {
    this.origin = origin;
    this.rpId = new URL(origin).hostname;
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    this.privateKey = privateKey;
    const jwk = publicKey.export({ format: "jwk" });
    // COSE_Key: kty EC2, alg ES256, crv P-256, x, y.
    this.cose = cbor(
      new Map<number, unknown>([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, Buffer.from(jwk.x ?? "", "base64url")],
        [-3, Buffer.from(jwk.y ?? "", "base64url")],
      ]),
    );
  }

  get credentialId() {
    return b64(this.id);
  }

  private authData(flags: number, attested: boolean): Buffer {
    this.counter += 1;
    const count = Buffer.alloc(4);
    count.writeUInt32BE(this.counter);
    const parts: Uint8Array[] = [sha(this.rpId), Buffer.from([flags]), count];
    if (attested) {
      const len = Buffer.alloc(2);
      len.writeUInt16BE(this.id.length);
      parts.push(Buffer.alloc(16), len, this.id, this.cose);
    }
    return Buffer.concat(parts);
  }

  private clientData(type: string, challenge: string, origin: string) {
    return Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  }

  /** A registration response for options from /webauthn/register/options. */
  register(options: { challenge: string }, o: AuthenticatorOptions = {}) {
    const uv = o.userVerified ?? true;
    const authData = this.authData(0x01 | (uv ? 0x04 : 0) | 0x40, true);
    const clientData = this.clientData(
      "webauthn.create",
      options.challenge,
      o.origin ?? this.origin,
    );
    const trusted = (o.attestation ?? "trusted") === "trusted";
    const attestationObject = cbor(
      new Map<string, unknown>([
        ["fmt", trusted ? "packed" : "none"],
        [
          "attStmt",
          trusted
            ? new Map<string, unknown>([
                ["alg", -7],
                [
                  "sig",
                  sign(
                    "sha256",
                    Buffer.concat([authData, sha(clientData)]),
                    TEST_ATTESTATION.privateKey,
                  ),
                ],
                ["x5c", [TEST_CERT]],
              ])
            : new Map(),
        ],
        ["authData", authData],
      ]),
    );
    return {
      id: this.credentialId,
      rawId: this.credentialId,
      type: "public-key",
      authenticatorAttachment: o.attachment ?? "platform",
      clientExtensionResults: {},
      response: {
        clientDataJSON: b64(clientData),
        attestationObject: b64(attestationObject),
        transports: ["internal"],
      },
    };
  }

  /** An assertion for options from /approve/{id}/webauthn/options. */
  assert(options: { challenge: string }, o: AuthenticatorOptions = {}) {
    const uv = o.userVerified ?? true;
    const authData = this.authData(0x01 | (uv ? 0x04 : 0), false);
    const clientData = this.clientData("webauthn.get", options.challenge, o.origin ?? this.origin);
    const signature = sign("sha256", Buffer.concat([authData, sha(clientData)]), this.privateKey);
    return {
      id: this.credentialId,
      rawId: this.credentialId,
      type: "public-key",
      authenticatorAttachment: o.attachment ?? "platform",
      clientExtensionResults: {},
      response: {
        clientDataJSON: b64(clientData),
        authenticatorData: b64(authData),
        signature: b64(signature),
      },
    };
  }
}
