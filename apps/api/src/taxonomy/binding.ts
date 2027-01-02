/** One current catalogue per application database. No scores or model answers here. */
export const bindingDDL = `
  CREATE TABLE IF NOT EXISTS catalogue_binding (
    singleton INTEGER PRIMARY KEY CHECK(singleton=1),
    version TEXT NOT NULL, grade_version TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS collection_redirects (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    old_form TEXT NOT NULL CHECK(old_form IN ('O','D')),
    old_id TEXT NOT NULL, taxon_key TEXT NOT NULL,
    identity TEXT NOT NULL CHECK(identity IN ('O','D')),
    PRIMARY KEY(user_id,old_form,old_id)
  ) WITHOUT ROWID;
`;
