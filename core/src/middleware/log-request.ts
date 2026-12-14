import {NextFunction, Request, Response} from "express";
import {log} from "../utils/utils";

export const logRequestMiddleware = (request: Request, response: Response, nextAction: NextFunction) => {
	let linesLen = 100 - (request.method + "    " + request.path + "    ").length;
	if (linesLen < 0) linesLen = 0;
	
	
	let linees =
		Array(linesLen)
			.fill("-")
			.join("")
	;
	
	const fieldsToAvoid = [
			"static"
			, "manifest"
			, "favicon"
			, ".png"
			, ".jpg"
			, ".css"
			, ".js"
			, 'health'
			, 'woff2'
			, '.html'
		]
	;
	
	
	if (fieldsToAvoid.filter(field => (request.path.indexOf(field) === -1)).length === fieldsToAvoid.length) {
		log('\n');
		console.log(Array(100).fill("#").join(""));
		console.log(request.method + "    " + request.path + "    " + linees);
		console.log(Array(100).fill("#").join("") + '\n');
		
		log('query della richiesta');
		log(request.query);
		
		if (request.path === '/') {
			log('user agent');
			log(request.headers['user-agent']);
		}
		
		log("\n\n");
	} else {
		log(request.method + "    " + request.path);
	}
	nextAction();
}
