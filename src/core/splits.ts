import type { SplitExpense, SplitGroup } from "./types";

export interface SplitBalance {
  memberID: string;
  name: string;
  paidPaise: number;
  owedPaise: number;
  netPaise: number;
}

export function splitBalances(group: SplitGroup, expenses: SplitExpense[]): SplitBalance[] {
  const rows = group.members.map((member) => ({
    memberID: member.id,
    name: member.name,
    paidPaise: 0,
    owedPaise: 0,
    netPaise: 0,
  }));
  const byID = new Map(rows.map((row) => [row.memberID, row]));
  for (const expense of expenses.filter((item) => item.groupID === group.id && !item.settled)) {
    const payer = byID.get(expense.paidByMemberID);
    if (payer) payer.paidPaise += expense.amountPaise;
    for (const share of expense.shares) {
      const member = byID.get(share.memberID);
      if (member) member.owedPaise += share.sharePaise;
    }
  }
  for (const row of rows) row.netPaise = row.paidPaise - row.owedPaise;
  return rows;
}

export function equalShares(amountPaise: number, memberIDs: string[]): Array<{ memberID: string; sharePaise: number }> {
  if (memberIDs.length === 0 || amountPaise <= 0) return [];
  const base = Math.trunc(amountPaise / memberIDs.length);
  let remainder = amountPaise - base * memberIDs.length;
  return memberIDs.map((memberID) => {
    const extra = remainder > 0 ? 1 : 0;
    remainder -= extra;
    return { memberID, sharePaise: base + extra };
  });
}
