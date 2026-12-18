/* eslint-disable */
import { getLocale, experimentalStaticLocale } from '../runtime.js';

/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */

/** @typedef {{}} Event_Guest_Picker_PlaceholderInputs */

const en_event_guest_picker_placeholder = /** @type {(inputs: Event_Guest_Picker_PlaceholderInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`name@customer.com, …`)
};

const de_event_guest_picker_placeholder = /** @type {(inputs: Event_Guest_Picker_PlaceholderInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`name@kunde.de, …`)
};

/**
* | output |
* | --- |
* | "name@customer.com, …" |
*
* @param {Event_Guest_Picker_PlaceholderInputs} inputs
* @param {{ locale?: "en" | "de" }} options
* @returns {LocalizedString}
*/
export const event_guest_picker_placeholder = /** @type {((inputs?: Event_Guest_Picker_PlaceholderInputs, options?: { locale?: "en" | "de" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Event_Guest_Picker_PlaceholderInputs, { locale?: "en" | "de" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "de") return de_event_guest_picker_placeholder(inputs)
	return en_event_guest_picker_placeholder(inputs)
});