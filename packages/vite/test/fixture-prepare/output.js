import { prepared as __zl_prepared } from "zerolith/internal";import { html as h, render, svg } from "zerolith";
import * as z from "zerolith";
import { other } from "./other.js";

const __zl_t0 = /*#__PURE__*/__zl_prepared(["","","","","",""], "<li zl$0 zl$1 zl$2 zl$3><!--zl$--></li>", [[1,"class",["row ",""]],[2,"selected",["",""]],[4,"click",["",""]],[3,"value",["",""]],[0,"",[]]]);const __zl_t1 = /*#__PURE__*/__zl_prepared(["","","","","",""], "\n    <ul title='list' zl$0>\n        <!--zl$-->\n        <li zl$2><!--zl$--> <!--zl$--></li>\n    </ul>\n", [[1,"data-count",["",""]],[0,"",[]],[1,"class",["empty ",""]],[0,"",[]],[0,"",[]]]);const __zl_t2 = /*#__PURE__*/__zl_prepared([""], "<em>yet</em>", []);const __zl_v2 = /*#__PURE__*/h(__zl_t2);const __zl_t3 = /*#__PURE__*/__zl_prepared(["",""], "<circle zl$0></circle>", [[1,"r",["",""]]]);const __zl_t4 = /*#__PURE__*/__zl_prepared(["",""], "<g><!--zl$--></g>", [[0,"",[]]]);export function Row(item, onPick)
{
    return h(__zl_t0, item.kind, item.selected, onPick, item.id, item.label);
}

export const List = (items) => z.html(__zl_t1,
 items.length,
 items.map((item) => Row(item, other)),
 items.length === 0 ? "shown" : "", "nothing", (__zl_v2)

);

export const Dot = (r) => svg(__zl_t3, r);

export const Chart = (points) => z.svg(__zl_t4, points.map((point) => Dot(point)));

render(List([]), "#app");
