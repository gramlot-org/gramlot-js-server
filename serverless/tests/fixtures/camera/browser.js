import {Page as BasePage} from '@gramlot/gramlot/page';
export class Page extends BasePage {
    static css_theme = false;
    main(root) {
        root.dataController({func:'attachCamera',_onStart:true});
        root.button('Take photo',{id:'take-photo',fire:'gramlot.device.camera?capture'});
    }
}
