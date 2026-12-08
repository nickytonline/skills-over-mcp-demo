# Test conventions (fictional)

- Name tests for behavior: `rejects an expired token`, not `test1`
- Arrange, act, assert, with a blank line between each part
- Prefer real objects and in-memory fakes over mocks; mock only at the network edge
- One focus per test, so a failure points at one cause
- Cover the empty, single and many cases for collections
- Never depend on test order, wall-clock time or the network
