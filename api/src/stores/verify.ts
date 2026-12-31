import crypto from 'node:crypto';

const EPOCH = Date.UTC(2026, 0, 1);

type Revocation = { url: string, id: string, secret: string };

export const createVerifier = (signingKeys: Record<number, string>, revocation?: Revocation) => {
    const ring = new Map(Object.entries(signingKeys).map(([version, key]) => [Number(version), Buffer.from(key, 'hex')]));
    let revoked = new Set<string>();

    const sync = async () => {
        if (!revocation) return;

        const res = await fetch(`${revocation.url}/api/keys/revoked`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id: revocation.id, secret: revocation.secret })
        });

        if (res.ok) revoked = new Set(((await res.json()) as { revoked: string[] }).revoked);
    };

    if (revocation) {
        sync().catch(() => { });
        setInterval(() => sync().catch(() => { }), 60 * 60 * 1000);
    }

    return (token: string) => {
        if (!token.startsWith('vk_')) return null;

        const raw = Buffer.from(token.slice(3), 'base64url');
        if (raw.length !== 24) return null;

        const body = raw.subarray(0, 12);
        const key = ring.get(body[0]!);
        if (!key) return null;

        const expected = crypto.createHmac('sha256', key).update(body).digest().subarray(0, 12);
        if (!crypto.timingSafeEqual(raw.subarray(12), expected)) return null;

        if (EPOCH + body.readUIntBE(9, 3) * 60000 < Date.now()) return null;

        const userId = body.readUInt32BE(1);
        const serial = body.readUInt16BE(5);
        if (revoked.has(`${userId}.${serial}`)) return null;

        return { userId, serial, scopes: body.readUInt16BE(7) };
    };
};
