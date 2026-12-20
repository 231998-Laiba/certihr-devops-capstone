import { errorText, label, money, parseCsv, pct } from './api.service';

describe('CSV parsing for the team scan', () => {
  it('turns rows into records and numbers into numbers', () => {
    const rows = parseCsv('EmployeeId,Age,OverTime\nE1,41,Yes\nE2,29,No\n');
    expect(rows).toEqual([{ EmployeeId: 'E1', Age: 41, OverTime: 'Yes' }, { EmployeeId: 'E2', Age: 29, OverTime: 'No' }]);
  });
  it('handles quotes, commas inside quotes and Windows line endings', () => {
    const rows = parseCsv('JobRole,Note\r\n"Research Scientist","a, b"\r\n');
    expect(rows[0]).toEqual({ JobRole: 'Research Scientist', Note: 'a, b' });
  });
  it('skips empty lines and returns nothing for an empty file', () => {
    expect(parseCsv('A\n1\n\n')).toEqual([{ A: 1 }]);
    expect(parseCsv('')).toEqual([]);
  });
});

describe('display helpers', () => {
  it('formats percentages', () => {
    expect(pct(0.8673)).toBe('86.7%');
    expect(pct(null)).toBe('-');
  });
  it('formats money for HR', () => {
    expect(money(1737434)).toBe('$1.74M');
    expect(money(60251)).toBe('$60.3k');
    expect(money(-831)).toBe('-$831');
    expect(money(null)).toBe('-');
  });
  it('uses friendly labels', () => {
    expect(label('OverTime')).toBe('Works overtime');
    expect(label('Unknown')).toBe('Unknown');
  });
});

describe('API error messages', () => {
  it('shows the validation details from the PHP API', () => {
    expect(errorText({ status: 422, error: { error: 'Invalid employee record', details: ['Age must be a number'] } })).toEqual(['Age must be a number']);
  });
  it('explains when the API cannot be reached', () => {
    expect(errorText({ status: 0 })[0]).toContain('not reachable');
  });
  it('falls back to the error field', () => {
    expect(errorText({ status: 401, error: { error: 'Please log in first' } })).toEqual(['Please log in first']);
  });
});
