import assert from "node:assert/strict";
import test from "node:test";

import { invoiceBank } from "../../config/company.js";

const company = { bankName: "Tax Bank", accountName: "AF Tax", accountNumber: "111", iban: "PK11", bankCode: "", branchCode: "", bankBranch: "Lahore" };

test("a sales tax invoice prints the sales tax account (D-081)", () => {
  assert.equal(invoiceBank({ ...company, ntAccountNumber: "222" }, "SALES_TAX").accountNumber, "111");
});

test("a non sales tax invoice prints its own account when one is set", () => {
  const bank = invoiceBank({ ...company, ntBankName: "Other Bank", ntAccountNumber: "222", ntIban: "PK22" }, "NON_TAX");
  assert.equal(bank.accountNumber, "222");
  assert.equal(bank.bankName, "Other Bank");
  assert.equal(bank.bankBranch, "", "never mixed with the sales tax account");
});

test("a non sales tax invoice falls back to the sales tax account when none is set", () => {
  assert.equal(invoiceBank({ ...company, ntAccountNumber: "  " }, "NON_TAX").accountNumber, "111");
});
