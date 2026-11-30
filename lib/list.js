const { requireValidYear } = require('./validate');

async function listRows(buildQuery) {
  const rows = [];
  const size = 250;
  for (let start = 0; ; start += size) {
    const { data, error } = await buildQuery().order('id').range(start, start + size - 1);
    if (error) return { error };
    rows.push(...data);
    if (data.length < size) return { data: rows };
  }
}

function listYearRows(supabase, table, userId, input) {
  const year = input === undefined ? null : requireValidYear(input);
  return listRows(() => {
    const query = supabase.from(table).select('*').eq('user_id', userId);
    return year === null ? query : query.eq('year', year);
  });
}

module.exports = { listRows, listYearRows };
