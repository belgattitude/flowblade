---
"@flowblade/sql-tag": minor
---

feat(sql-tag): `sql.fragments` for the optional joins

The absent parts (`false`, `null`, `undefined` or empty) are skipped, and the others are written on separate lines. Only `sql` fragments are accepted, a string throws.

```typescript
sql`
  SELECT u.id FROM users u
  ${sql.fragments([
    withOrders && sql`LEFT JOIN orders o ON o.user_id = u.id`,
    withCountry && sql`JOIN countries c ON c.id = u.country_id`,
  ])}
`;
```
