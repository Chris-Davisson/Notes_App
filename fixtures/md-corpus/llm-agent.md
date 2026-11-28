# Summary of Changes

I've updated the configuration loader and added tests. Here's what changed:

## Key Changes

1. **Config validation** — The loader now validates every key on first access.
2. **Error messages** — Errors list *every* problem at once, not just the first.
3. **Tests** — Added coverage for:
   * missing keys
   * mistyped values
   * unknown keys

## Files Modified

| File | Change |
|------|--------|
| `src/config/index.ts` | Added `parseConfig()` |
| `src/config/schema.ts` | New zod schemas |
| `README.md` | Documented the config files |

## Example

```typescript
const config = getConfig();
console.log(config.behavior.autosaveDebounceMs);
```

## Next Steps

- **_Optional:_** add a JSON schema for editor autocomplete
- Consider caching the parsed config
- See [the architecture doc](./ARCHITECTURE.md) for context

---

**Note:** All tests pass locally. Let me know if you'd like any adjustments!
