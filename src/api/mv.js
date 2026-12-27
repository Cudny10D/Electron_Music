import request from '../utils/request'

/** 获取 MV 详情（标题、封面、可用清晰度等） */
export function getMVDetail(id) {
  return request({
    url: '/mv/detail',
    method: 'get',
    params: { mvid: id }
  })
}

/** 获取 MV 播放地址；r 为清晰度（1080 / 720 / 480 / 240） */
export function getMVUrl(id, r = 1080) {
  return request({
    url: '/mv/url',
    method: 'get',
    params: { id, r }
  })
}
