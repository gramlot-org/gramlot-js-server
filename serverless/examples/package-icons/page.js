// CI fixture for the icons and metaformats of a .grmltx header, not an example of the page-writing API.
import {Page as BasePage} from '@gramlot/gramlot/page';
export const BRAND = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1 1'%3E%3Crect width='1' height='1'/%3E%3C/svg%3E";
export class Page extends BasePage {
    static title = 'Package icons';
    main(root) {
        this.addIcon('brand', BRAND);
        this.addMetaformat('yesno', 'Yes;No');
        root.h1('Packaged icons');
        root.button('Brand', {id: 'brand', icon: 'brand'});
    }
}
