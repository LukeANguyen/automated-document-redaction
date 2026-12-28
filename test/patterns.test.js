import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  isValidDob,
  isValidIpv4,
  isValidLuhn,
  isValidSsn,
} from '../src/core/patterns.js';

describe('PII validators', () => {
  it('validates credit cards using Luhn checksum', () => {
    assert.equal(isValidLuhn('4111-1111-1111-1111'), true);
    assert.equal(isValidLuhn('4111 1111 1111 1111'), true);
    assert.equal(isValidLuhn('3782 822463 10005'), true);
    assert.equal(isValidLuhn('4111-1111-1111-1112'), false);
    assert.equal(isValidLuhn('123456'), false);
    assert.equal(isValidLuhn('4111-1111-1111-ABCD'), false);
  });

  it('validates SSN rules per SSA constraints', () => {
    assert.equal(isValidSsn('123-45-6789'), true);
    assert.equal(isValidSsn('123 45 6789'), true);
    assert.equal(isValidSsn('000-45-6789'), false);
    assert.equal(isValidSsn('666-45-6789'), false);
    assert.equal(isValidSsn('900-45-6789'), false);
    assert.equal(isValidSsn('123-00-6789'), false);
    assert.equal(isValidSsn('123-45-0000'), false);
  });

  it('validates IPv4 octets without leading zeros', () => {
    assert.equal(isValidIpv4('192.168.1.1'), true);
    assert.equal(isValidIpv4('203.0.113.42'), true);
    assert.equal(isValidIpv4('255.255.255.255'), true);
    assert.equal(isValidIpv4('256.0.0.1'), false);
    assert.equal(isValidIpv4('192.168.01.1'), false);
    assert.equal(isValidIpv4('1.2.3'), false);
  });

  it('validates DOB calendar dates including leap years', () => {
    assert.equal(isValidDob('1994-07-19'), true);
    assert.equal(isValidDob('2000-02-29'), true);
    assert.equal(isValidDob('1999-02-29'), false);
    assert.equal(isValidDob('03/14/1988'), true);
    assert.equal(isValidDob('July 19, 1994'), true);
    assert.equal(isValidDob('13/45/1990'), false);
    assert.equal(isValidDob('1850-01-01'), false);
  });
});
