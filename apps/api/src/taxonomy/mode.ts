/** The only service modes are a released pair or an isolated local preview. */
export function catalogueMode(): "fixed" | "preview" {
  const mode = process.env.BIOTRACE_CATALOGUE_MODE?.trim() || "fixed";
  if (mode === "fixed" || (mode === "preview" && process.env.NODE_ENV !== "production")) return mode;
  throw new Error("Unsupported or unreleased BioTrace catalogue mode");
}
