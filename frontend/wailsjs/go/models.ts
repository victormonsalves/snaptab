export namespace capture {
	
	export class ScreenInfo {
	    width: number;
	    height: number;
	    virtualX: number;
	    virtualY: number;
	    virtualWidth: number;
	    virtualHeight: number;
	
	    static createFrom(source: any = {}) {
	        return new ScreenInfo(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.width = source["width"];
	        this.height = source["height"];
	        this.virtualX = source["virtualX"];
	        this.virtualY = source["virtualY"];
	        this.virtualWidth = source["virtualWidth"];
	        this.virtualHeight = source["virtualHeight"];
	    }
	}
	export class WindowInfo {
	    id: number;
	    title: string;
	    processName: string;
	    x: number;
	    y: number;
	    width: number;
	    height: number;
	    isMinimized: boolean;
	    isBrowser: boolean;
	
	    static createFrom(source: any = {}) {
	        return new WindowInfo(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.title = source["title"];
	        this.processName = source["processName"];
	        this.x = source["x"];
	        this.y = source["y"];
	        this.width = source["width"];
	        this.height = source["height"];
	        this.isMinimized = source["isMinimized"];
	        this.isBrowser = source["isBrowser"];
	    }
	}

}

export namespace main {
	
	export class ScreenshotRequest {
	    mode: string;
	    windowId: number;
	    x: number;
	    y: number;
	    width: number;
	    height: number;
	    format: string;
	    quality: number;
	    copyToClipboard: boolean;
	    hideApp: boolean;
	
	    static createFrom(source: any = {}) {
	        return new ScreenshotRequest(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.mode = source["mode"];
	        this.windowId = source["windowId"];
	        this.x = source["x"];
	        this.y = source["y"];
	        this.width = source["width"];
	        this.height = source["height"];
	        this.format = source["format"];
	        this.quality = source["quality"];
	        this.copyToClipboard = source["copyToClipboard"];
	        this.hideApp = source["hideApp"];
	    }
	}
	export class ScreenshotResult {
	    item: storage.MediaItem;
	    previewUrl: string;
	    width: number;
	    height: number;
	    copied: boolean;
	
	    static createFrom(source: any = {}) {
	        return new ScreenshotResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.item = this.convertValues(source["item"], storage.MediaItem);
	        this.previewUrl = source["previewUrl"];
	        this.width = source["width"];
	        this.height = source["height"];
	        this.copied = source["copied"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class VideoSessionInfo {
	    sessionId: string;
	    path: string;
	
	    static createFrom(source: any = {}) {
	        return new VideoSessionInfo(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.sessionId = source["sessionId"];
	        this.path = source["path"];
	    }
	}

}

export namespace storage {
	
	export class Config {
	    outputDir: string;
	    defaultFormat: string;
	    defaultVideoFormat: string;
	    defaultFps: number;
	    copyToClipboard: boolean;
	
	    static createFrom(source: any = {}) {
	        return new Config(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.outputDir = source["outputDir"];
	        this.defaultFormat = source["defaultFormat"];
	        this.defaultVideoFormat = source["defaultVideoFormat"];
	        this.defaultFps = source["defaultFps"];
	        this.copyToClipboard = source["copyToClipboard"];
	    }
	}
	export class MediaItem {
	    name: string;
	    path: string;
	    kind: string;
	    format: string;
	    sizeBytes: number;
	    modTime: string;
	
	    static createFrom(source: any = {}) {
	        return new MediaItem(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.path = source["path"];
	        this.kind = source["kind"];
	        this.format = source["format"];
	        this.sizeBytes = source["sizeBytes"];
	        this.modTime = source["modTime"];
	    }
	}

}

