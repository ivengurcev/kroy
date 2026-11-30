import { normalizeImageSource } from '../../shared/imageSource.mjs';
import { normalizeRichText } from '../../shared/richText.mjs';

export function heroPhotoOptions({ photo, captionTitle = '', description }) {
    return {
        photo: typeof photo === 'string' ? photo : normalizeImageSource(photo)?.src,
        captionTitle,
        description: normalizeRichText(description),
    };
}
