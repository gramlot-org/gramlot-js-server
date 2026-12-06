/** The browser file of page.js: every call is counted on globalThis.gramlotModuleSentinel. */
export class Logic {
    prepara(kwargs) {
        globalThis.gramlotModuleSentinel = (globalThis.gramlotModuleSentinel ?? 0) + 1;
        return `${kwargs.base}: ${kwargs._reason}`;
    }
}
