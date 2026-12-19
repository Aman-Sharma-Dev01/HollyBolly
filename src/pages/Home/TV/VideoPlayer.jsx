import { memo } from 'react';
import PropTypes from 'prop-types';
import StreamPlayer from '../StreamPlayer';

function VideoPlayer({ tvId, season = 1, episode = 1, title }) {
    const media = { type: 'tv', id: Number(tvId), season: Number(season), episode: Number(episode), title };
    return tvId ? <StreamPlayer media={media} /> : null;
}

const numberOrString = PropTypes.oneOfType([PropTypes.string, PropTypes.number]);
VideoPlayer.propTypes = {
    tvId: numberOrString.isRequired,
    season: numberOrString,
    episode: numberOrString,
    title: PropTypes.string,
};

export default memo(VideoPlayer);
