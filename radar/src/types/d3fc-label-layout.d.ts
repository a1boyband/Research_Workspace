declare module "d3fc-label-layout" {
  export interface LabelLayoutRectangle {
    x: number;
    y: number;
    width: number;
    height: number;
    hidden?: boolean;
    location?: string;
  }

  export interface LabelLayoutStrategy {
    (rectangles: LabelLayoutRectangle[]): LabelLayoutRectangle[];
    bounds(rectangle: LabelLayoutRectangle): LabelLayoutStrategy;
    bounds(): LabelLayoutRectangle | undefined;
  }

  export function layoutGreedy(): LabelLayoutStrategy;
}
