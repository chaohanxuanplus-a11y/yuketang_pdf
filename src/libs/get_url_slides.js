import { order_config } from './common.js';
import { imageKey, slideDedupKey, extractGenericSlidePageNum, organizeSlides } from './page_adapter.js';

/**
 * PPT图片链接提取
 * @param {HTMLElement} el_dialog 整体 dialog DOM 对象
 * @param {Object} options
 * @return {Array} 链接列表
 */
export default function get_url_slides(el_dialog, { sortByPageNumber = order_config.enabled } = {}){
    try{
        var el_swiper = el_dialog.getElementsByClassName("pptSwiper")[0];
        var el_slides = el_swiper.getElementsByClassName("swiper-slide");
        var baseURI = (el_dialog.ownerDocument && el_dialog.ownerDocument.baseURI) || document.baseURI;
        var items = [];
        for (let i = 0; i < el_slides.length; i++){
            let img = el_slides[i].getElementsByTagName("img")[0];
            if (!img || !img.src) continue;
            let url = img.src;
            items.push({
                url,
                key: imageKey(url, baseURI),
                dedupKey: slideDedupKey(url, baseURI),
                pageNum: extractGenericSlidePageNum(el_slides[i])
            });
        }
        if (items.length > 0 && items.every(item => item.pageNum === null)) {
            var thumbSelectors = ['.ppt_thumb > *', '.thumb_list > *', '.slide-list > .slide-item'];
            for (var sel of thumbSelectors) {
                var thumbs = Array.from(el_dialog.querySelectorAll(sel));
                if (thumbs.length === el_slides.length && thumbs.length === items.length) {
                    var thumbNums = thumbs.map(t => extractGenericSlidePageNum(t));
                    if (thumbNums.some(n => n !== null)) {
                        for (let i = 0; i < items.length; i++) {
                            items[i].pageNum = thumbNums[i];
                        }
                        break;
                    }
                }
            }
        }
        var organized = organizeSlides(items, { sortByPageNumber, allowMultiDeckSplit: true });
        var url_slides = organized.slides.map(item => item.url);
        var noteParts = [];
        if (organized.sortedByPage && organized.reordered) noteParts.push('已按原页码重排');
        if (organized.dedupCount > 0) noteParts.push(`去重 ${organized.dedupCount} 页`);
        var note = noteParts.length ? `（${noteParts.join('，')}）` : '';
        console.groupCollapsed(`雨课堂课件PDF下载工具：提取到 ${url_slides.length} 页 PPT${note}`);
        console.table(url_slides);
        console.groupEnd();
        return url_slides;
    } catch(err){
        return new Array();
    }
}
