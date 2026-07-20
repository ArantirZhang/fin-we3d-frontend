// Test setup: register a real DOM (with a real localStorage) for every test
// run, so component tests can render into `document` and `config-local.test.ts`
// gets working storage without a hand-rolled stand-in.
import { GlobalRegistrator } from "@happy-dom/global-registrator";

GlobalRegistrator.register();

// The hand-rolled localStorage polyfill this file used to carry (before
// happy-dom was registered above) is gone: happy-dom's registration always
// provides a real, spec-correct localStorage, so the guard it used to sit
// behind (`typeof localStorage === "undefined"`) is never true anymore.

// Deliberately nothing else is imported here. `@testing-library/dom`
// computes its `screen` export once, at module-evaluation time
// (`typeof document !== 'undefined' && document.body`) — not lazily behind a
// getter. ES `import` statements are hoisted above a module's own top-level
// code regardless of where they're written, so an `import ... from
// "@testing-library/react"` anywhere in *this* file would be evaluated
// before the `GlobalRegistrator.register()` call above ever runs, and
// `screen` would be permanently wired to its "no global document" failure
// path. Test files that import `@testing-library/react` are safe because
// they load strictly after this preload module has finished running.
