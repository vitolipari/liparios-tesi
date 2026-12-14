import multer from 'multer';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';

// cartella upload
const uploadDir = path.join(process.cwd(), 'uploads', 'profiles');

// creala se non esiste
if (!fs.existsSync(uploadDir)) {
	fs.mkdirSync(uploadDir, { recursive: true });
}

// storage su disco
const storage = multer.diskStorage({
	destination: (req, file, cb) => {
		cb(null, uploadDir);
	},
	
	filename: (req, file, cb) => {
		const ext = path.extname(file.originalname).toLowerCase();
		
		const safeExt = ['.jpg', '.jpeg', '.png', '.webp'].includes(ext)
			? ext
			: '.jpg';
		
		const filename = `${Date.now()}-${crypto.randomUUID()}${safeExt}`;
		
		cb(null, filename);
	}
});

// filtro file
const fileFilter: multer.Options['fileFilter'] = (req, file, cb) => {
	if (!file.mimetype.startsWith('image/')) {
		return cb(new Error('Solo immagini consentite'));
	}
	
	cb(null, true);
};

// export middleware
export const uploadProfileImage = multer({
	storage,
	fileFilter,
	limits: {
		fileSize: 5 * 1024 * 1024 // 5MB
	}
});
