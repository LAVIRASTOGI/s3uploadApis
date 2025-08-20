# S3 Reader

A simple Express.js server to read and access data from AWS S3 buckets.

## Features

- 📁 List objects in S3 bucket with pagination
- 📄 Stream and download files from S3
- 🔗 Generate presigned URLs for direct access
- 🎯 JSON parsing for JSON files
- 📦 Binary file support (images, PDFs, etc.)

## Setup

### 1. Install Dependencies

```bash
npm install
```

### 2. Configure Environment Variables

Create a `.env` file in the root directory with the following variables:

```env
# AWS Configuration
AWS_REGION=us-east-1
AWS_ACCESS_KEY_ID=your_access_key_here
AWS_SECRET_ACCESS_KEY=your_secret_key_here

# S3 Configuration
S3_BUCKET=your-bucket-name
DEFAULT_PREFIX=

# Server Configuration
PORT=3000
```

### 3. AWS Credentials

You can provide AWS credentials in several ways:

**Option A: Environment Variables (Recommended)**

```env
AWS_ACCESS_KEY_ID=your_access_key_here
AWS_SECRET_ACCESS_KEY=your_secret_key_here
```

**Option B: AWS CLI Configuration**

```bash
aws configure
```

**Option C: IAM Role (if running on EC2)**

### 4. Run the Server

```bash
npm start
```

The server will start on `http://localhost:3000` (or the port specified in your `.env` file).

## API Endpoints

### GET /

Get service information and available endpoints.

### GET /list?prefix=optional-folder-path

List objects in the S3 bucket under a specific prefix (folder).

**Example:**

```
GET /list?prefix=products/
```

**Response:**

```json
{
  "bucket": "my-bucket",
  "prefix": "products/",
  "count": 5,
  "objects": [
    {
      "key": "products/file1.json",
      "size": 1024,
      "lastModified": "2023-01-01T00:00:00.000Z"
    }
  ]
}
```

### GET /file?key=path/to/file

Get file content from S3.

**Parameters:**

- `key` (required): S3 object key
- `download` (optional): Set to `true` to force download

**Examples:**

```
GET /file?key=products/sample.json
GET /file?key=images/photo.jpg&download=true
```

**For JSON files:**

```json
{
  "key": "products/sample.json",
  "contentType": "application/json",
  "metadata": {},
  "data": { "name": "Product", "price": 99.99 }
}
```

### GET /signed-url?key=path/to/file

Generate a presigned URL for direct access to S3 objects.

**Example:**

```
GET /signed-url?key=products/image.jpg
```

**Response:**

```json
{
  "key": "products/image.jpg",
  "url": "https://my-bucket.s3.amazonaws.com/products/image.jpg?...",
  "expiresIn": 60
}
```

## Usage Examples

### List all files in a folder

```bash
curl "http://localhost:3000/list?prefix=documents/"
```

### Get a JSON file

```bash
curl "http://localhost:3000/file?key=data/config.json"
```

### Download an image

```bash
curl "http://localhost:3000/file?key=images/photo.jpg&download=true" -o photo.jpg
```

### Get a presigned URL

```bash
curl "http://localhost:3000/signed-url?key=documents/report.pdf"
```

## Error Handling

The server provides detailed error messages for common issues:

- Missing environment variables
- Invalid S3 bucket or region
- File not found
- Permission errors

## Security Notes

- Ensure your AWS credentials have minimal required permissions
- Consider using IAM roles instead of access keys when possible
- The server runs on localhost by default - configure proper security for production use
