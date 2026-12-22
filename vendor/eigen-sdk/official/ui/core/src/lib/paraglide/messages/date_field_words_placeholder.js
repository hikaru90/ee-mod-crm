/* eslint-disable */
import { getLocale, experimentalStaticLocale } from '../runtime.js';

/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */

/** @typedef {{}} Date_Field_Words_PlaceholderInputs */

const en_date_field_words_placeholder = /** @type {(inputs: Date_Field_Words_PlaceholderInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`e.g. next Friday`)
};

const de_date_field_words_placeholder = /** @type {(inputs: Date_Field_Words_PlaceholderInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`z. B. nächsten Freitag`)
};

/**
* | output |
* | --- |
* | "e.g. next Friday" |
*
* @param {Date_Field_Words_PlaceholderInputs} inputs
* @param {{ locale?: "en" | "de" }} options
* @returns {LocalizedString}
*/
export const date_field_words_placeholder = /** @type {((inputs?: Date_Field_Words_PlaceholderInputs, options?: { locale?: "en" | "de" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Date_Field_Words_PlaceholderInputs, { locale?: "en" | "de" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "de") return de_date_field_words_placeholder(inputs)
	return en_date_field_words_placeholder(inputs)
});