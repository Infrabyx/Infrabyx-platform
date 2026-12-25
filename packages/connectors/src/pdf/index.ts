// PDF adapters (IPB-01 PDF): `pdf-text` (text per page from an AV-clean upload; PR-LDC-39, R1-D-160),
// `pdf-mark` (a line of text on every page, and PDF/A; PR-UDF-139, R1-D-611) and `pdf-pictures` (pages
// as pictures: some of them, marked, or with places blacked out; PR-LD-29, R1-D-643). All read the file
// in a worker thread under limits; the last needs two optional packages. Adapters for the other file
// operations (pdf-lib, pdfcpu) follow when a product needs them.
export * from "./text.js";
export * from "./mark.js";
export * from "./pictures.js";
