import {Page as BasePage} from '@gramlot/gramlot/page';

/** The automatic companion exports Logic separately from the page. */
export class Page extends BasePage {
    static title = 'With Logic';

    main(root) {
        root.div('^result', {id: 'result'});
        root.dataFormula({result_path: 'result', func: 'twice', base: '=base', _init: true});
        root.dataSetter({destination_path: 'base', value: 'ok'});
    }
}
