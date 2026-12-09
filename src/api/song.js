import request from "../utils/request";

/**
 * 调用此接口 , 可获取推荐新音乐
 * 可选参数 : limit: 取出数量 , 默认为 10 (不支持 offset)
 * @param {number} limit 
 */
export function getNewestSong() {
    return request({
        url: '/personalized/newsong',
        method: 'get',
        params: {
            limit: 10
        }
    })
}

/**
 * 说明: 调用此接口,传入歌曲 id, 可获取音乐是否可用,返回 { success: true, message: 'ok' } 
 * 或者 { success: false, message: '亲爱的,暂无版权' }
 * @param {number} id 
 * @returns 
 */
export function checkMusic(id) {
    return request({
        url: '/check/music',
        method: 'get',
        params: {
            id: id
        }
    })
}

/**
 * 必选参数 : id : 音乐 id level: 播放音质等级, 
 * 分为 standard => 标准,higher => 较高, exhigh=>极高, lossless=>无损, hires=>Hi-Res
 * @param {number} id 
 * @returns 
 */
export function getMusicUrl(id,level) {
    return request({
        url: '/song/url/v1',
        method: 'get',
        params: {
            id: id,
            level: level
        }
    })
}

// 音质档位 -> 码率，旧版取流接口只认 br
const QUALITY_BR = {
    standard: 128000,
    higher: 192000,
    exhigh: 320000,
    lossless: 999000,
    hires: 1999000
}

/**
 * 旧版取流接口 /song/url。
 * /song/url/v1 在部分网络下会被网易云判为「网络环境存在风险」(-460)，
 * 而旧接口对同样请求照常返回，所以作为兜底。
 * @param {number} id
 * @param {string} level 音质档位
 */
export function getMusicUrlLegacy(id, level) {
    return request({
        url: '/song/url',
        method: 'get',
        params: {
            id: id,
            br: QUALITY_BR[level] || 320000
        }
    })
}

/**
 * 说明 : 调用此接口 , 传入音乐 id, 可喜欢该音乐
 * 必选参数 : id: 歌曲 id
 * 可选参数 : like: 布尔值 , 默认为 true 即喜欢 , 若传 false, 则取消喜欢
 * @param {*} id 
 * @returns 
 */
 export function likeMusic(id,like) {
    return request({
        url: '/like',
        method: 'get',
        params: {
            id: id,
            like: like,
            timestamp: new Date().getTime()
        }
    })
}

/**
 * 说明 : 调用此接口 , 传入音乐 id 可获得对应音乐的歌词 ( 不需要登录 )
 * 必选参数 : id: 音乐 id
 * @param {*} id 
 * @returns 
 */
 export function getLyric(id) {
    return request({
        url: '/lyric',
        method: 'get',
        params: {
            id: id,
        }
    })
}
/**
 * 说明 : 调用此接口 , 传入歌曲 id 列表, 可获取歌曲详细信息
 * @param {Array|string} ids
 */
export function getSongDetail(ids) {
    return request({
        url: '/song/detail',
        method: 'get',
        params: {
            ids: Array.isArray(ids) ? ids.join(',') : ids
        }
    })
}

/**
 * 相似歌曲：传入歌曲 id，返回同风格作品
 */
export function getSimiSong(id) {
  return request({ url: '/simi/song', method: 'get', params: { id } })
}

/**
 * 相似歌单
 */
export function getSimiPlaylist(id) {
  return request({ url: '/simi/playlist', method: 'get', params: { id } })
}
