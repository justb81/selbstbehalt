// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// One problem at a time: a form names the first field to correct, says why right below it
// (`FieldProblem.svelte`) and puts the focus there.

/** Why a form cannot be saved yet, and the field it is about. */
export interface FormProblem {
  field: string;
  message: string;
}

/** What a number field holds, `null` while it is empty. */
export type Entry = number | null;

/** An amount in EUR without fractions of a cent, 0 included. */
export const isAmount = (value: Entry): value is number =>
  value !== null && value >= 0 && Math.abs(value * 100 - Math.round(value * 100)) < 1e-6;

const problemId = (form: string) => `${form}-problem`;

/** What connects a field with the problem it has. `form` tells the forms of a page apart. */
export function fieldProps(form: string, field: string, problem: FormProblem | null) {
  const isWrong = problem?.field === field;
  return {
    id: `${form}-${field}`,
    'aria-invalid': isWrong || undefined,
    'aria-describedby': isWrong ? problemId(form) : undefined,
  };
}

/** The id and the text below the fields it stands for, `null` when none of them is wrong. */
export function problemBelow(form: string, fields: string[], problem: FormProblem | null) {
  if (!problem || !fields.includes(problem.field)) return null;
  return { id: problemId(form), message: problem.message };
}
