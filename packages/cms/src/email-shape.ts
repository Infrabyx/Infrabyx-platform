// The e-mail shapes the forms and the gated downloads accept. Each lookahead checks the domain
// once, so a long value that fails is read in linear time, not quadratic (R1-D-429).

/** A form field of kind `email`: a top-level label of two characters or more. */
const FORM_EMAIL = /^[^\s@]+@(?=[^\s@]+$)[^\s@]+\.[^\s@]{2,}$/;
/** The work e-mail a gated download asks for. */
const LEAD_EMAIL = /^[^\s@]+@(?=[^\s@]+$)[^\s@]+\.[^\s@]+$/;

export const isFormEmail = (v: string): boolean => FORM_EMAIL.test(v);
export const isLeadEmail = (v: string): boolean => LEAD_EMAIL.test(v);
