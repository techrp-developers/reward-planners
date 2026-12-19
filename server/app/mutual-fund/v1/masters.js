/**
 * Code lists for the account-opening form (what each NSE code means).
 *
 * NSE's API spec says "refer to the tax status / occupation / state sheet" but those sheets are
 * a separate workbook that is not part of the spec PDF. The lists below were copied from the dropdowns
 * on NSE's own Member Desk (Master > Client Registration) on 2026-12-19, so their codes and labels are
 * NSE's. What is still missing is marked `complete: false`:
 *   verified: true   confirmed by NSE (Member Desk dropdown, NSE's own validation messages, a report,
 *                    or stated outright in the API spec).
 *   verified: false  the code is accepted by our validator but its meaning is not confirmed,
 *                    so `label` is null. Never guess a label: a wrong code becomes a compliance
 *                    error on a real investor's record.
 * Every list the individual-investor form uses is now confirmed (`ready_for_launch`). Re-copy them if NSE changes its lists.
 */
const ok = (code, label) => ({ code, label, verified: true });
const unknown = (code) => ({ code, label: null, verified: false });
/** Builds options from "CODE:Label" pairs copied from NSE's Member Desk dropdowns (confirmed 2026-12-19). */
const pairs = (list) => list.map((entry) => { const at = entry.indexOf(":"); return ok(entry.slice(0, at), entry.slice(at + 1)); });

const GROUPS = Object.freeze({
  tax_status: {
    label: "Tax status", field: "tax_status", complete: true,
    note: "NSE's full list. The app registers resident individuals only today (supported: true); the other codes are for non-individual accounts, which are onboarded in Member Desk.",
    options: pairs(["01:Individual", "02:On behalf of minor", "03:HUF", "04:Company", "05:AOP", "06:Partnership firm", "07:Body corporate", "08:Trust",
      "09:Society", "10:Others", "11:NRI - Others", "12:DFI", "13:Sole proprietorship", "21:NRI - Repatriable (NRE)", "22:OCB", "23:FII",
      "24:NRI - NRO [non repatriation]", "25:Overseas corp. body - others", "26:NRI child", "27:NRI - HUF (NRO)", "28:NRI - minor (NRO)", "29:NRI - HUF (NRE)",
      "31:Provident fund", "32:Super annuation fund", "33:Gratuity fund", "34:Pension fund", "36:Mutual funds FOF schemes", "37:NPS trust",
      "38:Global development network", "39:FCRA", "41:QFI - Individual", "42:QFI - Minors", "43:QFI - Corporate", "44:QFI - Pension funds",
      "45:QFI - Hedge funds", "46:QFI - Mutual funds", "47:LLP", "48:Non-profit organization (NPO)", "51:Public limited company",
      "52:Private limited company", "53:Unlisted company", "54:Mutual funds", "55:FPI - Category I", "56:FPI - Category II", "57:FPI - Category III",
      "58:Financial institution", "59:Body of individuals", "60:Insurance company", "61:OCI - Repatriation", "62:OCI - Non repatriation",
      "70:Person of Indian origin", "72:Government body", "73:Defense establishment", "74:Non - government organisation",
      "75:Section 25 / Section 8 company", "76:Artificial juridical person", "77:Seafarer NRE", "78:Seafarer NRO", "79:Local authority",
      "80:Person of Indian origin [PIO] - NRO"]).map((option) => ({ ...option, supported: option.code === "01" })),
  },
  gender: { label: "Gender", field: "gender", complete: true, options: [ok("M", "Male"), ok("F", "Female"), ok("O", "Other"), ok("T", "Transgender")] },
  occupation: {
    label: "Occupation", field: "occupation_code", complete: true,
    options: pairs(["01:Business", "02:Services", "03:Professional", "04:Agriculture", "05:Retired", "06:Housewife", "07:Student", "08:Others"]),
  },
  holding_nature: { label: "Mode of holding", field: "holding_nature", complete: true, options: [ok("SI", "Single"), ok("JO", "Joint"), ok("AS", "Anyone or survivor")] },
  client_type: { label: "Account type", field: "client_type", complete: true, options: [ok("P", "Physical (no demat)"), ok("D", "Demat")] },
  kyc_type: {
    label: "KYC type", field: "primary_holder_kyc_type", complete: true,
    options: pairs(["C:CKYC compliant", "K:KRA compliant", "B:Biometric e-KYC", "E:Aadhaar e-KYC"]),
  },
  dividend_payment_mode: {
    label: "Payout mode", field: "div_pay_mode", complete: true,
    options: pairs(["01:Cheque", "02:Direct credit", "03:ECS", "04:NEFT", "05:RTGS"]),
  },
  communication_mode: { label: "Communication mode", field: "communication_mode", complete: true, options: pairs(["E:Electronic", "M:Mobile", "P:Physical"]) },
  paperless: { label: "Paperless", field: "paperless_flag", complete: true, options: [ok("Z", "Paperless"), ok("P", "Paper")] },
  contact_declaration: {
    label: "Whose mobile or email", field: "mobile_declaration_flag", complete: true,
    note: "Applies to mobile_declaration_flag and email_declaration_flag (and the second and third holder equivalents).",
    options: pairs(["SE:Self", "SP:Spouse", "DC:Dependent children", "DS:Dependent siblings", "DP:Dependent parents", "GD:Guardian", "PM:PMS", "CD:Custodian", "PO:POA"]),
  },
  nomination_opt: { label: "Add a nominee", field: "nomination_opt", complete: true, options: [ok("Y", "Yes"), ok("N", "No")] },
  nomination_authentication: {
    label: "How the nomination is confirmed", field: "nomination_authentication", complete: true,
    options: [ok("W", "Wet signature"), ok("O", "OTP authentication"), ok("E", "eSign")],
  },
  nominee_relationship: {
    label: "Nominee relationship", field: "nominees[].relationship", complete: true,
    note: "Send the two-digit code. NSE rejects a word.",
    options: pairs(["01:Aunt", "02:Brother-in-law", "03:Brother", "04:Daughter", "05:Daughter-in-law", "06:Father", "07:Father-in-law", "08:Grand daughter",
      "09:Grand father", "10:Grand mother", "11:Grand son", "12:Mother-in-law", "13:Mother", "14:Nephew", "15:Niece", "16:Sister", "17:Sister-in-law",
      "18:Son", "19:Son-in-law", "20:Spouse", "21:Uncle", "22:Others", "23:Court appointed legal guardian"]),
  },
  nominee_identity_type: { label: "Nominee ID type", field: "nominees[].identity_type", complete: true, options: pairs(["1:PAN", "2:Aadhaar", "3:Driving licence", "4:OCI / passport"]) },
  guardian_relationship: { label: "Guardian relationship (minor's account)", field: "guardian_relation", complete: true, options: pairs(["06:Father", "13:Mother", "23:Court appointed legal guardian"]) },
  bank_account_type: {
    label: "Bank account type", field: "banks[].account_type", complete: true,
    note: "As NSE lists it for an individual (Member Desk, 2026-12-19). NRI accounts (NRE / NRO) are not supported by the app.",
    options: pairs(["SB:Savings", "CB:Current"]),
  },
  state: {
    label: "State", field: "state", complete: true,
    note: "NSE's list, as shown in Member Desk. Some states appear twice (Telangana TS/TG, Andhra Pradesh AP/AD, Uttarakhand UL/UC, Delhi DL/ND): offer one code per state.",
    options: pairs(["AN:Andaman Nicobar", "AP:Andhra Pradesh", "AD:Andhra Pradesh (new)", "AR:Arunachal Pradesh", "AS:Assam", "BH:Bihar", "CH:Chandigarh",
      "CG:Chhattisgarh", "DN:Dadra", "DD:Daman and Diu", "DL:Delhi", "GO:Goa", "GU:Gujarat", "HA:Haryana", "HP:Himachal Pradesh", "JM:Jammu Kashmir",
      "JK:Jharkhand", "KA:Karnataka", "KE:Kerala", "LD:Lakshadweep", "MP:Madhya Pradesh", "MA:Maharashtra", "MN:Manipur", "ME:Meghalaya", "MI:Mizoram",
      "NA:Nagaland", "ND:New Delhi", "OR:Orissa", "OH:Others", "PO:Pondicherry", "PU:Punjab", "RA:Rajasthan", "SI:Sikkim", "TN:Tamil Nadu", "TS:Telangana",
      "TG:Telangana", "TR:Tripura", "UP:Uttar Pradesh", "UL:Uttarakhand", "UC:Uttaranchal", "WB:West Bengal"]),
  },
  country: { label: "Country", field: "country", complete: true, note: "The account form lists only India and sends the country NAME. FATCA sends a two-letter code.", options: [ok("INDIA", "India")] },
  fatca_address_type: { label: "FATCA address type", field: "address_type", complete: true, options: pairs(["1:Residential or business", "2:Residential", "3:Business", "4:Registered office", "5:Unspecified"]) },
  fatca_id_type: {
    label: "FATCA tax ID type", field: "id1_type", complete: true,
    options: pairs(["C:PAN card", "G:Aadhaar letter", "A:Passport", "B:Election ID card", "E:Driving licence", "D:ID card", "H:NREGA job card", "T:TIN (tax payer identification)",
      "I:Social security ID card", "C1:Company identification number", "E1:Global entity identification number", "G1:US GIIN", "F:Dependent visa", "K:Diplomat visa",
      "J:Student visa", "M:Mariner / seafarer (continuous discharge certificate)", "S:Sportsperson / professional (appropriate visa)", "O:Others", "X:Not categorized"]),
  },
  income_slab: { label: "Annual income", field: "income_slab", complete: true, options: pairs(["31:Below 1 lakh", "32:Above 1 lakh up to 5 lakh", "33:Above 5 lakh up to 10 lakh", "34:Above 10 lakh up to 25 lakh", "35:Above 25 lakh up to 1 crore", "36:Above 1 crore"]) },
  source_of_wealth: { label: "Source of wealth", field: "source_of_wealth", complete: true, options: pairs(["01:Salary", "02:Business income", "03:Gift", "04:Ancestral property", "05:Rental income", "06:Prize money", "07:Royalty", "08:Other"]) },
  pep: { label: "Politically exposed person", field: "pep_flag", complete: true, options: pairs(["N:Not politically exposed", "R:Relative of a politically exposed person", "Y:Politically exposed person"]) },
  fatca_occupation_type: { label: "Occupation type", field: "occupation_type", complete: true, options: pairs(["S:Service", "B:Business", "O:Others"]) },
});

/** The full response for GET /masters. */
function mastersResponse() {
  const groups = Object.fromEntries(Object.entries(GROUPS).map(([key, group]) => [key, {
    ...group,
    options: group.options.map((option) => ({ ...option })),
  }]));
  const incomplete = Object.entries(GROUPS).filter(([, group]) => !group.complete).map(([key]) => key);
  return {
    groups,
    ready_for_launch: incomplete.length === 0,
    incomplete,
    note: "Options with verified:false are accepted by NSE but their meaning is not confirmed, so they have no label. Do not release the account form until NSE's code masters are added.",
  };
}

module.exports = { GROUPS, mastersResponse };
