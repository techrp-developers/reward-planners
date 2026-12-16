// Employee fields a company's HR can allow us to fetch from their HRMS.
// `key` is the company_users column. To offer another field, add it here;
// it starts switched off for every company.
const EMPLOYEE_DATA_FIELDS = [
  { key: "name", label: "Full name", group: "Basic details" },
  { key: "contact", label: "Mobile number", group: "Basic details" },
  { key: "email", label: "Email address", group: "Basic details" },
  { key: "dob", label: "Date of birth", group: "Personal details", sensitive: true },
  { key: "address1", label: "Address line 1", group: "Personal details", sensitive: true },
  { key: "address2", label: "Address line 2", group: "Personal details", sensitive: true },
  { key: "department", label: "Department", group: "Work details" },
  { key: "role", label: "Role", group: "Work details" },
  { key: "reporting_manager", label: "Reporting manager", group: "Work details" },
  { key: "date_of_joining", label: "Date of joining", group: "Work details" },
  { key: "status", label: "Employment status", group: "Work details" },
  { key: "ctc", label: "CTC (salary)", group: "Compensation", sensitive: true },
];

module.exports = { EMPLOYEE_DATA_FIELDS };
