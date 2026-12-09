import request from "../utils/request";

/**
 * 调用此接口获取轮播图
 * @param {number} id 
 * @returns 
 */
export function getBanner(id) {
    return request({
        url: '/banner',
        method: 'get',
        params: {
            type: id
        }
    }).then(data => {
        return data
    })
}

/**
 * 说明 : 调用此接口 , 传入搜索关键词可以搜索该音乐 / 专辑 / 歌手 / 歌单 / 用户 , 关键词可以多个 , 以空格隔开 , 如 " 周杰伦 搁浅 "( 不需要登录 ), 可通过 /song/url 接口传入歌曲 id 获取具体的播放链接
 * 必选参数 : keywords : 关键词
 * 可选参数 : limit : 返回数量 , 默认为 30 offset : 偏移数量，用于分页 , 如 : 如 :( 页数 -1)*30, 其中 30 为 limit 的值 , 默认为 0
 * type: 搜索类型；默认为 1 即单曲 , 取值意义 : 1: 单曲, 10: 专辑, 100: 歌手, 1000: 歌单, 1002: 用户, 1004: MV, 1006: 歌词, 1009: 电台, 1014: 视频, 1018:综合, 2000:声音(搜索声音返回字段格式会不一样)
 * @param {*} id 
 * @returns 
 */
export function search(params) {
    return request({
        url: '/cloudsearch',
        method: 'get',
        params,
    })
}

/**
 * 搜索建议：输入关键词时推荐搜索条目
 * 必选参数 : keywords : 关键词；可选 : type : 'mobile' 走移动端数据
 * 返回 result.allMatch: [{ keyword, type, ... }]；部分版本返回分类数组，调用方需兜底。
 */
export function getSearchSuggest(params) {
    return request({
        url: '/search/suggest',
        method: 'get',
        params,
    })
}
/**
 * 排行榜列表（官方榜 / 全球榜）
 */
export function getToplist() {
  return request({ url: '/toplist', method: 'get' })
}

/**
 * 热门搜索关键词
 */
export function getHotSearch() {
  return request({ url: '/search/hot/detail', method: 'get' })
}
