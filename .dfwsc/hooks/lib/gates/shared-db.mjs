const normalizeTable = (table) => table?.replace(/["'`\[\]]/g, '').toLowerCase()

export function inspectSharedDatabase(tool, input, policy = {}) {
  if (typeof tool !== 'string' || !/(?:execute_sql|apply_migration)$/.test(tool)) return null
  const sql = input?.query ?? input?.sql ?? input?.statement
  if (typeof sql !== 'string' || !sql.trim()) return null
  if (policy.denySchemaChanges !== false && /\b(?:alter|create|drop|truncate|grant|revoke)\b/i.test(sql)) return 'schema-change'
  if (
    policy.requireWhereForUpdateDelete !== false
    && /\b(?:update|delete\s+from)\b/i.test(sql)
    && !/\bwhere\b/i.test(sql)
  ) return 'unbounded-write'

  const tables = [...sql.matchAll(/\b(?:insert\s+into|update|delete\s+from)\s+([^\s(;]+)/gi)]
    .map((match) => normalizeTable(match[1]))
    .filter(Boolean)
  const denied = new Set((policy.deniedTables ?? []).map(normalizeTable))
  const allowed = new Set((policy.allowedTables ?? []).map(normalizeTable))
  if (tables.some((table) => denied.has(table))) return 'denied-table'
  if (allowed.size && tables.some((table) => !allowed.has(table))) return 'table-not-allowed'
  return null
}
