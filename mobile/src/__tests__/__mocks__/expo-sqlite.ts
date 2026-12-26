// The app never uses expo-sqlite directly in tests: SqliteStorage takes an SqlDriver, and tests pass an
// in-memory one (src/checklists/__tests__/memoryDriver.ts). This mock only keeps imports resolvable.
export const openDatabaseAsync = jest.fn(() => Promise.reject(new Error("expo-sqlite is not available in tests")));
export const deleteDatabaseAsync = jest.fn(() => Promise.resolve());
