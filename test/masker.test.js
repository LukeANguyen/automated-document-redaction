import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { maskValue } from '../src/core/masker.js';

describe('maskValue', () => {
  it('supports typed tag masking', () => {
    assert.equal(maskValue('ssn', '123-45-6789', { mode: 'tag' }), '[SSN]');
    assert.equal(maskValue('credit_card', '4111-1111-1111-1111', { mode: 'tag' }), '[CREDIT_CARD]');
    assert.equal(maskValue('email', 'a@example.com', { mode: 'tag' }), '[EMAIL]');
    assert.equal(maskValue('phone', '805-555-0192', { mode: 'tag' }), '[PHONE]');
    assert.equal(maskValue('ipv4', '203.0.113.42', { mode: 'tag' }), '[IP_ADDRESS]');
    assert.equal(maskValue('dob', '1994-07-19', { mode: 'tag' }), '[DOB]');
  });

  it('supports partial masking keeping minimal suffix', () => {
    assert.equal(maskValue('ssn', '123-45-6789', { mode: 'partial' }), '***-**-6789');
    assert.equal(
      maskValue('credit_card', '4111-1111-1111-1234', { mode: 'partial' }),
      '****-****-****-1234',
    );
    assert.equal(maskValue('phone', '(805) 555-0192', { mode: 'partial' }), '***-***-0192');
    assert.equal(maskValue('email', 'jordan@example.com', { mode: 'partial' }), 'j***@example.com');
    assert.equal(maskValue('ipv4', '203.0.113.42', { mode: 'partial' }), '203.0.*.*');
    assert.equal(maskValue('dob', '1994-07-19', { mode: 'partial' }), '**-**-1994');
  });

  it('supports full masking preserving delimiters', () => {
    assert.equal(maskValue('ssn', '123-45-6789', { mode: 'full' }), '***-**-****');
    assert.equal(maskValue('email', 'a.b@ex.co', { mode: 'full' }), '*.*@**.**');
  });

  it('supports deterministic HMAC hash masking', () => {
    const a = maskValue('ssn', '123-45-6789', { mode: 'hash', hmacSecret: 'secret-1' });
    const b = maskValue('ssn', '123-45-6789', { mode: 'hash', hmacSecret: 'secret-1' });
    const c = maskValue('ssn', '123-45-6789', { mode: 'hash', hmacSecret: 'secret-2' });
    assert.equal(a, b);
    assert.notEqual(a, c);
    assert.match(a, /^\[SSN:[0-9a-f]{12}\]$/);
  });

  it('throws on unsupported mode', () => {
    assert.throws(() => maskValue('ssn', '123-45-6789', { mode: 'invalid' }), /Unsupported masking mode/);
  });
});
