import {BrowserCameraProvider} from '@gramlot/gramlot';
export class Logic {
    attachCamera() { this.page.dvc.attach(new BrowserCameraProvider({document:this.page.src.renderer.destination.ownerDocument})); }
}
