// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';

import { fieldProps, isAmount, problemBelow } from './form-problem.js';

const problem = { field: 'name', message: 'Bitte einen Namen eingeben.' };

describe('fieldProps', () => {
  it('connects the wrong field with its message', () => {
    const props = fieldProps('add', 'name', problem);
    expect(props).toEqual({
      id: 'add-name',
      'aria-invalid': true,
      'aria-describedby': problemBelow('add', ['name'], problem)!.id,
    });
  });

  it.each([null, problem])('leaves the others alone', (current) => {
    const props = fieldProps('add', 'birth', current);
    expect(props['aria-invalid']).toBeUndefined();
    expect(props['aria-describedby']).toBeUndefined();
  });
});

describe('problemBelow', () => {
  it('only speaks below the fields it is about', () => {
    expect(problemBelow('add', ['birth', 'name'], problem)?.message).toBe(problem.message);
    expect(problemBelow('add', ['birth'], problem)).toBeNull();
    expect(problemBelow('add', ['name'], null)).toBeNull();
  });
});

describe('isAmount', () => {
  it.each([0, 19.9, 1234.56])('takes %s', (value) => expect(isAmount(value)).toBe(true));
  it.each([null, -1, 1.234])('refuses %s', (value) => expect(isAmount(value)).toBe(false));
});
