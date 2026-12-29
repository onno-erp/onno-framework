package su.onno.web;

import org.springframework.core.io.AbstractResource;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpHeaders;
import org.springframework.web.servlet.resource.HttpResource;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.URL;

/**
 * A resource served with extra response headers, under {@code filename}, which decides its media type
 * (a {@code .js.br} body is still JavaScript).
 */
class ResourceWithHeaders extends AbstractResource implements HttpResource {

    private final Resource delegate;
    private final String filename;
    private final HttpHeaders headers = new HttpHeaders();

    ResourceWithHeaders(Resource delegate, String filename, HttpHeaders extra) {
        this.delegate = delegate;
        this.filename = filename;
        headers.putAll(extra);
    }

    @Override public HttpHeaders getResponseHeaders() { return headers; }
    @Override public boolean exists() { return delegate.exists(); }
    @Override public boolean isReadable() { return delegate.isReadable(); }
    @Override public boolean isOpen() { return delegate.isOpen(); }
    @Override public boolean isFile() { return delegate.isFile(); }
    @Override public URL getURL() throws IOException { return delegate.getURL(); }
    @Override public URI getURI() throws IOException { return delegate.getURI(); }
    @Override public File getFile() throws IOException { return delegate.getFile(); }
    @Override public InputStream getInputStream() throws IOException { return delegate.getInputStream(); }
    @Override public long contentLength() throws IOException { return delegate.contentLength(); }
    @Override public long lastModified() throws IOException { return delegate.lastModified(); }
    @Override public Resource createRelative(String path) throws IOException { return delegate.createRelative(path); }
    @Override public String getFilename() { return filename; }
    @Override public String getDescription() { return delegate.getDescription(); }
}
