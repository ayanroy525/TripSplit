/**
 * Expense form validation helpers.
 *
 * A split requires at least 2 participants: with only one participant there
 * is no split (that person owes/gets 100%), which is almost always an
 * accidental deselection in the form.
 */
export function getExpenseParticipantError(participants: string[]): string | null {
  if (!participants || participants.length < 2) {
    return "Please select at least 2 participants to split this bill.";
  }
  return null;
}
