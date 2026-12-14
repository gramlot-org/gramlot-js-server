import {Page as BasePage} from '@gramlot/gramlot/page';

/** A page whose Logic, in page_aux.js, authors the typed literals Bag and createDecimal, the names the
 * core exports at @gramlot/gramlot/page beside Page. */
export class Page extends BasePage {
    static title = 'Typed literals';

    main(root) {
        root.div('^sum', {id: 'sum'});
        root.dataFormula({result_path: 'sum', func: 'sum', _init: true});
    }
}
