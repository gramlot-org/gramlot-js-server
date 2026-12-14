import {Page as Hello} from './page.js';

/** The quick-start page with a stylesheet, for the directory export: Page.css is a
 * root-relative URL resolved inside the exported directory. The file styled_aux.js exports
 * the logic of page_aux.js again. */
export class Page extends Hello {
    static css = ['/theme.css'];
}
