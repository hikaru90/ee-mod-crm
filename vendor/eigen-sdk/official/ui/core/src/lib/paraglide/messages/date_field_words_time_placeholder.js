/* eslint-disable */
import { getLocale, experimentalStaticLocale } from '../runtime.js';

/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */

/** @typedef {{}} Date_Field_Words_Time_PlaceholderInputs */

const en_date_field_words_time_placeholder = /** @type {(inputs: Date_Field_Words_Time_PlaceholderInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`e.g. tomorrow at 3 pm`)
};

const de_date_field_words_time_placeholder = /** @type {(inputs: Date_Field_Words_Time_PlaceholderInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`z. B. morgen um 15 Uhr`)
};

/**
* | output |
* | --- |
* | "e.g. tomorrow at 3 pm" |
*
* @param {Date_Field_Words_Time_PlaceholderInputs} inputs
* @param {{ locale?: "en" | "de" }} options
* @returns {LocalizedString}
*/
export const date_field_words_time_placeholder = /** @type {((inputs?: Date_Field_Words_Time_PlaceholderInputs, options?: { locale?: "en" | "de" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Date_Field_Words_Time_PlaceholderInputs, { locale?: "en" | "de" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "de") return de_date_field_words_time_placeholder(inputs)
	return en_date_field_words_time_placeholder(inputs)
});