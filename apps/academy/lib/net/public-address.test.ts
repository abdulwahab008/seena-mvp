// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { addressProblem, isPublicIp } from './public-address';

describe('isPublicIp', () => {
  it('refuses every address an outsider could not reach', () => {
    const notPublic = [
      '0.0.0.0', '10.0.0.1', '10.255.255.255', '100.64.0.1', '100.127.255.254', '127.0.0.1', '127.8.9.10',
      '169.254.169.254', '172.16.0.1', '172.31.255.255', '192.0.0.1', '192.0.2.5', '192.168.1.1', '198.18.0.1',
      '198.51.100.7', '203.0.113.9', '224.0.0.1', '240.0.0.1', '255.255.255.255',
      '::', '::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1', '::ffff:a9fe:a9fe', '::7f00:1', '64:ff9b::7f00:1', '64:ff9b::a00:1',
      'fc00::1', 'fd12:3456:789a::1', 'fe80::1', 'fec0::1', 'ff02::1', '2001:db8::1', '2001::1', '2002:7f00:1::1', '100::1',
      'fe80::1%eth0', 'not-an-address', '', '1.2.3', '999.1.1.1',
    ];
    for (const address of notPublic) expect(isPublicIp(address), address).toBe(false);
  });

  it('accepts ordinary public addresses, including the neighbours of the private ranges', () => {
    const open = [
      '1.1.1.1', '8.8.8.8', '9.255.255.255', '11.0.0.1', '100.63.255.255', '100.128.0.1', '172.15.255.255', '172.32.0.1',
      '192.167.255.255', '192.169.0.1', '198.17.255.255', '198.20.0.1', '203.0.112.1', '223.255.255.255',
      '2606:4700:4700::1111', '2a00:1450:4001:81b::200e', '::ffff:8.8.8.8', '64:ff9b::808:808',
    ];
    for (const address of open) expect(isPublicIp(address), address).toBe(true);
  });
});

describe('addressProblem', () => {
  it('lets an ordinary https address through', () => {
    for (const url of ['https://api.example-sms.pk/send', 'https://sms.example.pk:8443/api/send?x=1', 'https://8.8.8.8/send', 'https://[2606:4700:4700::1111]/send']) {
      expect(addressProblem(url), url).toBeNull();
    }
  });

  it('refuses addresses that are not https, carry a password, or point inside a private network', () => {
    expect(addressProblem('sms.example.pk/send')).toMatch(/full address/);
    expect(addressProblem('http://sms.example.pk/send')).toMatch(/https/);
    expect(addressProblem('ftp://sms.example.pk/send')).toMatch(/https/);
    expect(addressProblem('https://user:pass@sms.example.pk/send')).toMatch(/user name and password/);
    const inside = [
      'https://127.0.0.1/send', 'https://localhost/send', 'https://LOCALHOST./send', 'https://app.localhost/x', 'https://169.254.169.254/latest/meta-data/',
      'https://10.1.2.3/', 'https://192.168.0.10:8443/', 'https://[::1]/', 'https://[fd00::1]/', 'https://[::ffff:127.0.0.1]/',
      'https://intranet/send', 'https://db.internal/', 'https://printer.local/', 'https://nas.lan/',
      // Other ways of writing 127.0.0.1: the URL parser turns each into the dotted form first.
      'https://2130706433/', 'https://0x7f000001/', 'https://0177.0.0.1/', 'https://127.1/',
    ];
    for (const url of inside) expect(addressProblem(url), url).toMatch(/private network/);
  });
});
