/* eslint-disable */
import { getLocale, experimentalStaticLocale } from '../runtime.js';

/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */

/** @typedef {{}} Date_Field_Words_LabelInputs */

const en_date_field_words_label = /** @type {(inputs: Date_Field_Words_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Describe the date`)
};

const de_date_field_words_label = /** @type {(inputs: Date_Field_Words_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Datum beschreiben`)
};

/**
* | output |
* | --- |
* | "Describe the date" |
*
* @param {Date_Field_Words_LabelInputs} inputs
* @param {{ locale?: "en" | "de" }} options
* @returns {LocalizedString}
*/
export const date_field_words_label = /** @type {((inputs?: Date_Field_Words_LabelInputs, options?: { locale?: "en" | "de" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Date_Field_Words_LabelInputs, { locale?: "en" | "de" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "de") return de_date_field_words_label(inputs)
	return en_date_field_words_label(inputs)
});