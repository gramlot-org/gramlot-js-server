import {Page as BasePage} from '@gramlot/gramlot/page';

/** A second page: Page builds the page. The file registration_aux.js has Logic, the methods the
 * page calls in the browser. The data typed in the form live under the path `modulo` and leave the
 * browser only through the buttons of gramlot.utl.inout. */
export class Page extends BasePage {
    static title = 'Registration';
    static css = ['/site.css'];

    main(root) {
        const menu = root.nav({class: 'menu', 'aria-label': 'Pages'});
        menu.a('Home', {href: '../index.html'});
        menu.a('Registration', {href: 'index.html', aria_current: 'page'});
        root.h1('Registration');
        const form = root.div({datapath: 'modulo'});
        form.html_label('Name', {for: 'name'});
        form.input({id: 'name', value: '^.name', live: true});
        form.html_label('Email', {for: 'email'});
        form.input({id: 'email', type: 'email', value: '^.email', live: true});
        form.p('^.summary', {id: 'summary'});
        form.dataFormula({result_path: '.summary', func: 'summary', name: '^.name', email: '^.email', _init: true});

        const buttons = root.div({id: 'buttons'});
        buttons.button('Send by email', {id: 'send',
            action: "gramlot.utl.inout.sendMail('modulo', 'office@example.org')"});
        buttons.button('Save', {id: 'save', action: "gramlot.utl.inout.save('modulo', 'registration.json')"});
        buttons.button('Reload a saved file', {id: 'restore', action: "gramlot.utl.inout.restore('modulo')"});
        buttons.button('Download JSON', {id: 'download',
            action: "gramlot.utl.inout.download('modulo', 'registration.json', 'json')"});
    }
}
