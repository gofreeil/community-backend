// node --test src/utils/webPush.test.ts
import assert from 'node:assert/strict';
import { createDecipheriv, createECDH, hkdfSync, randomBytes } from 'node:crypto';
import test from 'node:test';
import webpush from 'web-push';
import { networkHost, pickDevices, validDevice, vapidKeys } from './webPush.ts';

const browser = () => {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = randomBytes(16);
  return { ecdh, auth, dev: { endpoint: 'https://fcm.googleapis.com/fcm/send/x', p256dh: ecdh.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } };
};

test('the key is stable per secret and always 32 bytes', () => {
  assert.deepEqual(vapidKeys('a'), vapidKeys('a'));
  assert.notEqual(vapidKeys('a').publicKey, vapidKeys('b').publicKey);
  for (let i = 0; i < 1500; i++) assert.equal(Buffer.from(vapidKeys(`s${i}`).privateKey, 'base64url').length, 32);
  assert.throws(() => vapidKeys(''));
});

test('web-push accepts the key, and the browser can open the message', () => {
  const { ecdh, auth, dev } = browser();
  const req = webpush.generateRequestDetails({ endpoint: dev.endpoint, keys: dev }, 'שלום', { vapidDetails: { subject: 'https://gofreeil.com', ...vapidKeys('a') } });
  assert.match(String(req.headers.Authorization), /^vapid t=/);
  const b = req.body as Buffer;
  const salt = b.subarray(0, 16);
  const serverKey = b.subarray(21, 21 + b[20]);
  const ikm = hkdfSync('sha256', ecdh.computeSecret(serverKey), auth, Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), serverKey]), 32);
  const cek = hkdfSync('sha256', Buffer.from(ikm), salt, 'Content-Encoding: aes128gcm\0', 16);
  const nonce = hkdfSync('sha256', Buffer.from(ikm), salt, 'Content-Encoding: nonce\0', 12);
  const data = b.subarray(21 + b[20]);
  const dec = createDecipheriv('aes-128-gcm', Buffer.from(cek), Buffer.from(nonce));
  dec.setAuthTag(data.subarray(-16));
  const plain = Buffer.concat([dec.update(data.subarray(0, -16)), dec.final()]);
  assert.equal(plain.subarray(0, -1).toString(), 'שלום');
});

test('only real browser push services and real keys are accepted', () => {
  const { dev } = browser();
  assert.ok(validDevice(dev));
  for (const endpoint of ['http://fcm.googleapis.com/x', 'https://127.0.0.1/x', 'https://evilgoogleapis.com/x', 'https://fcm.googleapis.com.evil.com/x', 'https://fcm.googleapis.com:8080/x', 'https://a@fcm.googleapis.com/x', 'x', 5]) assert.equal(validDevice({ ...dev, endpoint }), false, String(endpoint));
  assert.equal(validDevice({ ...dev, auth: 'AAAA' }), false);
  assert.equal(validDevice({ ...dev, p256dh: Buffer.alloc(65, 4).toString('base64url') }), false);
});

test('network addresses only', () => {
  assert.equal(networkHost('https://singles.gofreeil.com/a'), 'singles.gofreeil.com');
  assert.equal(networkHost('https://gofreeil.com'), 'gofreeil.com');
  for (const u of ['https://evilgofreeil.com', 'https://gofreeil.com.evil.com', 'http://gofreeil.com', '/x', null, undefined]) assert.equal(networkHost(u), '');
});

test('one alert per device: the app of the same site first, otherwise the newest', () => {
  const rows = [
    { id: 1, endpoint: 'a', p256dh: '', auth: '', site: 'x', device_id: 'phone', updatedAt: '2026-01-01' },
    { id: 2, endpoint: 'b', p256dh: '', auth: '', site: 'y', device_id: 'phone', updatedAt: '2026-01-03' },
    { id: 3, endpoint: 'c', p256dh: '', auth: '', site: 'z', device_id: 'phone', updatedAt: '2026-01-02' },
    { id: 4, endpoint: 'd', p256dh: '', auth: '', site: 'y', device_id: '', updatedAt: '2026-01-01' },
    { id: 5, endpoint: 'e', p256dh: '', auth: '', site: 'y', device_id: '', updatedAt: '2026-01-01' },
  ];
  for (const order of [rows, [...rows].reverse()]) {
    assert.deepEqual(pickDevices(order, 'x').map((r) => r.id).sort(), [1, 4, 5]);
    assert.deepEqual(pickDevices(order, 'none').map((r) => r.id).sort(), [2, 4, 5]);
  }
});
