import { memo } from 'react';
import PropTypes from 'prop-types';
import StreamPlayer from '../StreamPlayer';

function VideoPlayer({ movieId, title }) {
    return movieId ? <StreamPlayer media={{ type: 'movie', id: Number(movieId), title }} /> : null;
}

VideoPlayer.propTypes = {
    movieId: PropTypes.oneOfType([PropTypes.string, PropTypes.number]).isRequired,
    title: PropTypes.string,
};

export default memo(VideoPlayer);
