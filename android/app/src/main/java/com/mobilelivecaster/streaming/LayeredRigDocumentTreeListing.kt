package com.mobilelivecaster.streaming

import android.content.ContentResolver
import android.net.Uri
import android.provider.DocumentsContract
import java.io.InputStream

/**
 * Device adapter from a SAF document tree to [LayeredRigSourceListing]: the direct children of the selected directory,
 * never recursive. All rules live in [LayeredRigListingPackageSource].
 */
internal class LayeredRigDocumentTreeListing(
    private val contentResolver: ContentResolver,
    private val treeUri: Uri,
    private val directoryId: String = DocumentsContract.getTreeDocumentId(treeUri),
) : LayeredRigSourceListing {
    override fun entries(): List<LayeredRigSourceEntry>? {
        val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, directoryId)
        val projection = arrayOf(
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE,
        )
        val cursor = contentResolver.query(childrenUri, projection, null, null, null) ?: return null
        return cursor.use {
            val entries = ArrayList<LayeredRigSourceEntry>(cursor.count.coerceAtLeast(0))
            while (cursor.moveToNext()) {
                entries.add(
                    LayeredRigSourceEntry(
                        name = cursor.getString(1).orEmpty(),
                        isDirectory = cursor.getString(2) == DocumentsContract.Document.MIME_TYPE_DIR,
                        token = cursor.getString(0).orEmpty(),
                    ),
                )
            }
            entries
        }
    }

    override fun open(entry: LayeredRigSourceEntry): InputStream? =
        contentResolver.openInputStream(DocumentsContract.buildDocumentUriUsingTree(treeUri, entry.token))
}
