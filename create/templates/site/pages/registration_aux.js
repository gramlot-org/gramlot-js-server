/** The browser file of the page registration.js: Logic has the methods the page calls in the browser. */
export class Logic {
    /** A formula method receives the resolved parameters and returns the result. */
    summary(kwargs) {
        if (!kwargs.name) return 'Type your name.';
        return kwargs.email ? `${kwargs.name} <${kwargs.email}>` : `${kwargs.name}, now your email.`;
    }
}
