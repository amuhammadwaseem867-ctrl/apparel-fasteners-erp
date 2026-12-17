/*
 * Company identity printed on documents, from the company's own document
 * templates (AF7 sales tax invoice, gate pass, packing list). Phone, email,
 * tax registration and bank details are not on those templates, so they
 * stay empty until an administrator fills them in (Settings → Company
 * profile). Documents print only the fields that have a value.
 */

export const COMPANY = {
  name: "AF7",
  legalName: "Apparel Fastener (Pvt) Ltd",
  address: "Plot# 33 B Punjab Small Sundar Industrial Estate II, Raiwind Road, Lahore, Pakistan 54000",
  phone: "",
  email: "",
  taxRegistration: "",
  website: "www.afgroup.com.hk/AF7",
  bankName: "",
  accountName: "",
  accountNumber: "",
  iban: "",
  bankBranch: "",
  bankCode: "",
  branchCode: "",
  // D-081: the bank account printed on non sales tax invoices; empty = the one above.
  ntBankName: "",
  ntAccountName: "",
  ntAccountNumber: "",
  ntIban: "",
  ntBankCode: "",
  ntBranchCode: "",
  ntBankBranch: "",
  productionTime: "",
  paymentTerms: "",
  shipmentTerms: "",
  shipmentMode: "",
  portOfLoading: "",
  countryOfOrigin: "Pakistan",
  hsCode: "",
};

const BANK_KEYS = ["bankName", "accountName", "accountNumber", "iban", "bankCode", "branchCode", "bankBranch"];
const NON_TAX_KEY = (key) => `nt${key[0].toUpperCase()}${key.slice(1)}`;

/*
 * The bank account for an invoice (D-081): a sales tax invoice prints the
 * sales tax account; a non sales tax invoice prints its own account when
 * one is filled in under Settings, otherwise the sales tax account.
 */
export function invoiceBank(company, invoiceType) {
  const own = Object.fromEntries(BANK_KEYS.map((key) => [key, company?.[NON_TAX_KEY(key)] ?? ""]));
  const useNonTax = invoiceType === "NON_TAX" && Object.values(own).some((value) => String(value).trim());
  return useNonTax ? own : Object.fromEntries(BANK_KEYS.map((key) => [key, company?.[key] ?? ""]));
}
