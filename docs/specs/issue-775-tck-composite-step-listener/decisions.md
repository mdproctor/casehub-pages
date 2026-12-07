## D1: Listener placement — evaluator field vs ServiceRegistry

**Choice:** Evaluator field (mirror Java)
**Alternatives:**
- ServiceRegistry — TS idiom used for WaitProvider, EventEmitter; would make listener discoverable by steps
**Rationale:** Listeners are evaluator infrastructure, not step-visible services. The Java contract puts the listener on the evaluator with `withListener()`. Mirroring this keeps parity obvious and avoids polluting ServiceRegistry with infrastructure concerns.
**Trade-offs:** Steps cannot discover or interact with listeners directly — but that's intentional (listeners observe, they don't participate in step logic).
**Sources:** Java `StructuralStepEvaluator.java` (listener field, `evaluateInternal()` guards), TS `structural-evaluator.ts`
**Exploration:** quick
**Status:** captured
