import {Bag, Page as BasePage, UploadTarget} from '@gramlot/gramlot/page';
class Sink extends UploadTarget {
    constructor(fields,size) { super({maxBytes:size}); this.fields = fields; this.size = 0; }
    write(chunk) { this.size += chunk.byteLength; }
    finish() { return {state:'completed', result:{size:this.size, fields:this.fields}}; }
    abort() { return {state:'unsaved'}; }
    status() { return {state:'pending'}; }
}
export class Page extends BasePage {
    static css_theme = false;
    main(root) {
        root.dataSetter({destination_path:'uploads', value:new Bag()});
        root.uploader({id:'uploader', operation:'receive', storepath:'uploads', autoUpload:false});
    }
    receive(metadata) { return new Sink(metadata.fields, metadata.size); }
}
Page.registerUpload('receive');
